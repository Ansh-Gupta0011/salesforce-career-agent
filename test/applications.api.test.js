import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

/*
 * Application tracker + skill-gap endpoints against a SEPARATE test database.
 */

const TEST_URI = (process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test')
    .replace(/-test$/, '-tracker-test');
process.env.MONGODB_URI ||= TEST_URI;
process.env.LLM_PROVIDER = 'none';

const { createApp } = await import('../src/app.js');
const { Candidate, Skill, Job, Application, Outreach, HRContact } = await import('../src/models/index.js');
const { baselineProfile, baselineSkills } = await import('../src/config/candidateBaseline.js');
const { analyzeJob } = await import('../src/intelligence/analyzeJob.js');
const { toJobUpdate } = await import('../src/services/analysis/analysisAgent.js');
const { baselineContext } = await import('../src/services/analysis/candidateContext.js');

let available = true;
let server;
let base;

try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) throw new Error('Refusing non-test database');
    await mongoose.connection.dropDatabase();
    await Application.syncIndexes();
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
} catch (error) {
    if (/Refusing/.test(error.message)) throw error;
    available = false;
}

test.after(async () => {
    server?.close();
    if (available) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);
const HEADERS = { 'content-type': 'application/json', 'x-requested-with': 'career-agent' };
const send = async (method, url, body) => {
    const res = await fetch(`${base}${url}`, { method, headers: HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
};
const get = async url => {
    const res = await fetch(`${base}${url}`);
    return { status: res.status, body: await res.json() };
};

const DAY = 86400000;
let jobs;

it('setup', async () => {
    const { profileVersion, ...profile } = baselineProfile;
    const candidate = await Candidate.create(profile);
    await Skill.insertMany(baselineSkills.map(([name, category, aliases]) => ({ candidate: candidate._id, name, category, aliases, normalizedName: name.toLowerCase() })));

    const context = baselineContext();
    const descriptions = [
        'Requirements\n• 1-2 years Salesforce development.\n• Apex, LWC, SOQL.\n• Platform Developer I certification is mandatory.',
        'Requirements\n• 2+ years Salesforce development.\n• Apex and LWC. Must have Copado.',
        'Requirements\n• 1+ years Apex and LWC.\n• Platform Developer I certification required.',
        'Requirements\n• 1-3 years Salesforce development with Apex, LWC.\n• Platform Developer I certification is mandatory.',
        'Requirements\n• 2+ years Apex, SOQL, LWC. Must have Experience Cloud.'
    ];
    jobs = await Job.create(descriptions.map((description, i) => {
        const job = { title: 'Salesforce Developer', company: `Co${i}`, location: 'Jaipur', jobUrl: `https://co${i}.in/jobs/1`, description, source: 'Test' };
        const update = toJobUpdate(analyzeJob(job, context));
        return { ...job, ...update };
    }));
});

it('mark applied creates the application with appliedAt and a 7-day follow-up reminder', async () => {
    const { status, body } = await send('POST', '/api/applications', { jobId: String(jobs[0]._id), status: 'Applied', channel: 'Portal' });
    assert.equal(status, 200);
    assert.ok(body.application.appliedAt);
    const days = (new Date(body.application.nextFollowUpAt) - new Date(body.application.appliedAt)) / DAY;
    assert.ok(Math.abs(days - 7) < 0.01);
    assert.equal(body.application.statusHistory.at(-1).status, 'Applied');
});

it('list with counts; filter by status; invalid status rejected', async () => {
    await send('POST', '/api/applications', { jobId: String(jobs[1]._id), status: 'Shortlisted' });

    const all = await get('/api/applications');
    assert.equal(all.body.items.length, 2);
    assert.equal(all.body.counts.Applied, 1);
    assert.equal(all.body.counts.Shortlisted, 1);
    assert.equal(all.body.items[0].job.company.startsWith('Co'), true);

    const applied = await get('/api/applications?status=Applied');
    assert.equal(applied.body.items.length, 1);
    assert.equal((await get('/api/applications?status=Ghosted')).status, 400);
});

it('detail, update recruiter / notes / follow-up date; timeline records each status change', async () => {
    const { body: list } = await get('/api/applications?status=Applied');
    const id = list.items[0]._id;

    const updated = await send('PATCH', `/api/applications/${id}`, {
        recruiter: { name: 'Riya', email: 'riya@co0.in', phone: '9000000000' },
        notes: 'Spoke to Riya; send portfolio.',
        nextFollowUpAt: new Date(Date.now() + 3 * DAY).toISOString(),
        status: 'On Hold'
    });
    assert.equal(updated.status, 200);
    const app = updated.body.application;
    assert.equal(app.recruiter.name, 'Riya');
    assert.equal(app.notes, 'Spoke to Riya; send portfolio.');
    assert.equal(app.status, 'On Hold');
    assert.deepEqual(app.statusHistory.map(event => event.status), ['Applied', 'On Hold']);
    assert.ok(Array.isArray(updated.body.emails));

    // Clearing the follow-up date and removing a recruiter field.
    const cleared = await send('PATCH', `/api/applications/${id}`, { nextFollowUpAt: null, recruiter: { phone: '' } });
    assert.equal(cleared.body.application.nextFollowUpAt, undefined);
    assert.equal(cleared.body.application.recruiter.phone, undefined);
    assert.equal(cleared.body.application.recruiter.name, 'Riya');

    assert.equal((await send('PATCH', `/api/applications/${id}`, { status: 'Hired!!' })).status, 400);
    assert.equal((await send('PATCH', `/api/applications/${id}`, { recruiter: { email: 'not-an-email' } })).status, 400);
    assert.equal((await send('PATCH', `/api/applications/${id}`, { bogus: 1 })).status, 400);
    assert.equal((await send('PATCH', `/api/applications/${new mongoose.Types.ObjectId()}`, { notes: 'x' })).status, 404);
});

it('adding an interview moves the status to Interview Scheduled; outcome can be recorded; interview can be removed', async () => {
    const { body: list } = await get('/api/applications?status=Shortlisted');
    const id = list.items[0]._id;
    const when = new Date(Date.now() + 2 * DAY).toISOString();

    const added = await send('POST', `/api/applications/${id}/interviews`, { round: 'Technical round 1', scheduledAt: when, mode: 'Video' });
    assert.equal(added.status, 201);
    assert.equal(added.body.application.status, 'Interview Scheduled');
    const interviewId = added.body.application.interviews[0]._id;

    const reminders = await get('/api/applications/reminders');
    assert.equal(reminders.body.interviews.length, 1);
    assert.equal(reminders.body.interviews[0].round, 'Technical round 1');

    const outcome = await send('PATCH', `/api/applications/${id}/interviews/${interviewId}`, { outcome: 'Passed', notes: 'Went well' });
    assert.equal(outcome.body.application.interviews[0].outcome, 'Passed');
    assert.equal((await get('/api/applications/reminders')).body.interviews.length, 0, 'completed interviews leave the reminder list');

    assert.equal((await send('POST', `/api/applications/${id}/interviews`, { round: 'HR', scheduledAt: 'tomorrow' })).status, 400);

    const removed = await send('DELETE', `/api/applications/${id}/interviews/${interviewId}`);
    assert.equal(removed.body.application.interviews.length, 0);
    assert.equal(removed.body.application.status, 'Interview Scheduled', 'status stays as the user left it');
});

it('selected/rejected close the application and clear the follow-up reminder', async () => {
    const { body } = await send('POST', '/api/applications', { jobId: String(jobs[2]._id), status: 'Applied' });
    const closed = await send('PATCH', `/api/applications/${body.application._id}`, { status: 'Rejected' });
    assert.equal(closed.body.application.nextFollowUpAt, undefined);
});

it('reminders: overdue follow-ups and stale applications', async () => {
    const overdue = await Application.create({ job: jobs[3]._id, candidate: (await Candidate.findOne())._id, status: 'Applied', appliedAt: new Date(Date.now() - 9 * DAY), nextFollowUpAt: new Date(Date.now() - 2 * DAY) });
    const staleDoc = await Application.create({ job: jobs[4]._id, candidate: (await Candidate.findOne())._id, status: 'Applied', appliedAt: new Date(Date.now() - 20 * DAY) });
    await Application.collection.updateOne({ _id: staleDoc._id }, { $set: { updatedAt: new Date(Date.now() - 20 * DAY) }, $unset: { nextFollowUpAt: '' } });

    const { body } = await get('/api/applications/reminders');
    assert.ok(body.followUps.some(item => String(item.applicationId) === String(overdue._id)));
    assert.ok(body.stale.some(item => String(item.applicationId) === String(staleDoc._id)));
    assert.equal(body.total, body.followUps.length + body.interviews.length + body.stale.length);
});

it('detail includes the HR emails sent for the job', async () => {
    const contact = await HRContact.create({ email: 'hr@co3.in', companyName: 'Co3', domain: 'co3.in', source: 'job_description' });
    await Outreach.create({ job: jobs[3]._id, hrContact: contact._id, companyName: 'Co3', toEmail: 'hr@co3.in', mode: 'draft', status: 'sent', subject: 'Application', bodyText: 'Hello', sentAt: new Date() });
    const app = await Application.findOne({ job: jobs[3]._id });
    const { body } = await get(`/api/applications/${app._id}`);
    assert.equal(body.emails.length, 1);
    assert.equal(body.emails[0].toEmail, 'hr@co3.in');
});

it('add HR email to a job: saved as a manual contact; invalid and blocked emails refused', async () => {
    const job = jobs[1];
    const added = await send('POST', `/api/jobs/${job._id}/contact`, { email: '  Priya@Co1.in ', name: 'Priya' });
    assert.equal(added.status, 201);
    assert.equal(added.body.contact.email, 'priya@co1.in');
    assert.equal(added.body.contact.source, 'manual');

    const detail = await get(`/api/jobs/${job._id}`);
    assert.deepEqual(detail.body.contacts.map(contact => contact.email), ['priya@co1.in']);
    assert.equal(detail.body.job.contactResolution.status, 'found');

    assert.equal((await send('POST', `/api/jobs/${job._id}/contact`, { email: 'not an email' })).status, 400);
    assert.equal((await send('POST', `/api/jobs/${job._id}/contact`, { email: 'x@y.in\nBcc: z@z.in' })).status, 400);

    await HRContact.updateOne({ email: 'priya@co1.in' }, { $set: { doNotContact: true } });
    assert.equal((await send('POST', `/api/jobs/${job._id}/contact`, { email: 'priya@co1.in' })).status, 409);
});

it('skill gaps endpoint ranks the most common missing requirement', async () => {
    const { body } = await get('/api/career/skill-gaps');
    assert.equal(body.enoughData, true);
    assert.equal(body.relevantJobs, 5);
    assert.equal(body.skills[0].skill, 'Platform Developer I Certification');
    assert.equal(body.skills[0].requiredIn, 3);
    assert.equal(body.experience.total, 5);
});
