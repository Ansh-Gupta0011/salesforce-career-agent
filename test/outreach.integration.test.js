import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';

/*
 * Outreach + contact resolver + reply sync, end to end, against a SEPARATE
 * test database, a fake Gmail and fake HTTP/DNS. No real email is sent.
 */

const TEST_URI = (process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test')
    .replace(/-test$/, '-outreach-test');
process.env.MONGODB_URI ||= TEST_URI;

const { Candidate, Skill, Job, Outreach, HRContact, Application } = await import('../src/models/index.js');
const { runOutreach } = await import('../src/services/outreach/outreachAgent.js');
const { runReplySync } = await import('../src/services/outreach/replySync.js');
const { createContactResolver } = await import('../src/services/contacts/contactResolver.js');
const { baselineProfile, baselineSkills } = await import('../src/config/candidateBaseline.js');
const { fakeGmail, fakeHttp } = await import('./fixtures/fakeGmail.js');

let available = true;
try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) throw new Error('Refusing non-test database');
    await mongoose.connection.dropDatabase();
    await Promise.all([Outreach.syncIndexes(), HRContact.syncIndexes(), Application.syncIndexes(), Skill.syncIndexes()]);
} catch (error) {
    if (/Refusing/.test(error.message)) throw error;
    available = false;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outreach-test-'));
const cvPath = path.join(tmp, 'cv.pdf');
fs.writeFileSync(cvPath, Buffer.from('%PDF-1.4 candidate cv'));

test.after(async () => {
    if (available) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(tmp, { recursive: true, force: true });
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);

const ELEVEN_IST = new Date('2026-11-16T05:30:00Z');   // inside 10:00–13:00 IST
const FOUR_PM_IST = new Date('2026-11-16T10:30:00Z');  // outside
const DAY = 86400000;

const baseEnv = {
    TZ: 'Asia/Kolkata', OUTREACH_MODE: 'draft', OUTREACH_DAILY_CAP: 10, OUTREACH_SEND_WINDOW: '10:00-13:00',
    OUTREACH_BOUNCE_KILL_SWITCH: 2, OUTREACH_COMPANY_COOLDOWN_DAYS: 60, OUTREACH_RECOMMENDATIONS: 'Strong Match,Possible Match',
    OUTREACH_MIN_SCORE: 70, OUTREACH_FOLLOW_UP_DAYS: 7, OUTREACH_GAP_MINUTES: '3-8', GMAIL_LABEL_NAME: 'Apply in Companies',
    CONTACT_LOOKUPS_PER_RUN: 5
};

const http = () => fakeHttp({
    'https://beta.io/robots.txt': 'User-agent: *\nDisallow: /admin',
    'https://beta.io/careers': '<html><body>Write to <a href="mailto:careers@beta.io">careers@beta.io</a> or ceo@beta.io</body></html>',
    'https://gamma.dev/robots.txt': 'User-agent: *\nDisallow: /careers\nDisallow: /contact',
    'https://api.hunter.io/v2/domain-search': url => ({
        data: {
            emails: url.includes('domain=gamma.dev')
                ? [
                    { value: 'talent@gamma.dev', type: 'generic', confidence: 92 },
                    { value: 'jobs@gamma.dev', type: 'generic', confidence: 60 },
                    { value: 'priya.sharma@gamma.dev', type: 'personal', confidence: 99 }
                ]
                : []
        }
    }),
    'https://api.hunter.io/v2/email-verifier': url => ({ data: { status: /talent@gamma\.dev|careers@delta\.co\.in/.test(decodeURIComponent(url)) ? 'valid' : 'unknown' } })
});
const dns = { resolveMx: async domain => (domain === 'delta.co.in' ? [{ exchange: 'mx.delta.co.in', priority: 10 }] : []) };
const resolver = (env = baseEnv) => createContactResolver({ http: http(), env, dns, now: () => ELEVEN_IST });

const run = (options = {}) => runOutreach({
    env: baseEnv, now: ELEVEN_IST, resolver: resolver(options.env || baseEnv), sleep: async () => {}, random: () => 0, ...options
});

function makeJob(key, overrides = {}) {
    return {
        title: 'Salesforce Developer', company: `Company ${key}`, location: 'Jaipur', source: 'Test',
        jobUrl: `https://www.linkedin.com/jobs/view/${1000 + key.charCodeAt(0)}/`,
        recommendation: 'Strong Match', matchScore: 90, isActive: true, needsAnalysis: false,
        analysis: { roleCategory: 'Salesforce Developer', matchedMandatorySkills: ['Apex', 'Lightning Web Components', 'SOQL'], matchedPreferredSkills: [] },
        ...overrides
    };
}

let candidate;

it('setup', async () => {
    const { profileVersion, ...profile } = baselineProfile;
    candidate = await Candidate.create(profile);
    await Skill.insertMany(baselineSkills.map(([name, category, aliases]) => ({ candidate: candidate._id, name, category, aliases, normalizedName: name.toLowerCase() })));

    await Job.create([
        makeJob('A', { company: 'Acme', contactEmails: ['hr@acme.in'], matchScore: 95 }),          // tier 1
        makeJob('B', { company: 'Beta', jobUrl: 'https://beta.io/jobs/sf-dev', matchScore: 92 }),  // tier 2
        makeJob('C', { company: 'Cee', recommendation: 'Possible Match', matchScore: 75 }),       // no domain -> ready to apply
        makeJob('D', { company: 'Dee', recommendation: 'Not Suitable', matchScore: 95, contactEmails: ['hr@dee.in'] }),
        makeJob('E', { company: 'Acme', title: 'LWC Developer', contactEmails: ['jobs@acme.in'], matchScore: 88 }), // same company as A
        makeJob('F', { company: 'Eff', contactEmails: ['hr@eff.in'], analysis: { roleCategory: 'Salesforce Developer', redFlags: ['Training fee of ₹20,000'] } }),
        makeJob('G', { company: 'Gee', contactEmails: ['hr@gee.in'], dismissedAt: new Date() }),
        makeJob('H', { company: 'Low', contactEmails: ['hr@low.in'], recommendation: 'Possible Match', matchScore: 60 })
    ]);
});

it('blocked until profile and CV are complete (nothing written)', async () => {
    const gmail = fakeGmail();
    const summary = await run({ dryRun: false, gmail });

    assert.equal(summary.status, 'blocked');
    assert.ok(summary.problems.some(problem => /full name/.test(problem)));
    assert.ok(summary.problems.some(problem => /phone/.test(problem)));
    assert.ok(summary.problems.some(problem => /CV/.test(problem)));
    assert.equal(gmail.calls.length, 0);
    assert.equal(await Outreach.countDocuments(), 0);
});

it('complete the profile', async () => {
    await Candidate.updateOne({ _id: candidate._id }, {
        $set: { fullName: 'Test Candidate', phone: '+91 90000 00000', cv: { fileName: 'Test_CV.pdf', storagePath: cvPath, sizeBytes: 20, sha256: 'a'.repeat(64) } }
    });
});

it('preview (dry run): correct plan, no Gmail calls, no writes, no paid lookups', async () => {
    const gmail = fakeGmail();
    const summary = await run({ dryRun: true, gmail });
    const byCompany = Object.fromEntries(summary.plan.map(item => [item.company, item]));

    const acmePlans = summary.plan.filter(item => item.company === 'Acme');
    assert.equal(acmePlans[0].action, 'draft');
    assert.equal(acmePlans[0].to, 'hr@acme.in');
    assert.match(acmePlans[1].reason, /Already contacted Acme/, 'dry run applies the per-company limit within the run');
    assert.equal(byCompany.Beta.to, 'careers@beta.io', 'role address from careers page, not ceo@');
    assert.equal(byCompany.Cee.action, 'ready_to_apply');
    assert.match(byCompany.Eff.reason, /Red flags/);
    assert.equal(byCompany.Dee, undefined, 'Not Suitable never emailed');
    assert.equal(byCompany.Gee, undefined, 'dismissed job ignored');
    assert.equal(byCompany.Low, undefined, 'below minimum score');

    assert.equal(gmail.calls.length, 0);
    assert.equal(await Outreach.countDocuments(), 0);
    assert.equal(await HRContact.countDocuments(), 0);
});

it('draft mode: drafts with CV attached + label; application shortlisted; same-company cooldown', async () => {
    const gmail = fakeGmail();
    const summary = await run({ dryRun: false, gmail });

    assert.equal(summary.status, 'success', summary.problems.join('; '));
    assert.equal(summary.drafted, 2);
    assert.equal(summary.sent, 0);
    assert.ok(!gmail.calls.some(([name]) => name === 'sendMessage'), 'draft mode never sends');

    const acme = await Outreach.findOne({ toEmail: 'hr@acme.in' });
    assert.equal(acme.status, 'drafted');
    assert.equal(acme.mode, 'draft');
    const raw = gmail.decoded(acme.gmail.messageId);
    assert.match(raw, /filename="Test_CV.pdf"/);
    assert.match(raw, /^To: hr@acme\.in$/m);
    assert.ok(gmail.messages.get(acme.gmail.messageId).labelIds.includes(gmail.labels.get('Apply in Companies')));

    assert.equal((await Application.findOne({ job: acme.job })).status, 'Shortlisted');

    const lwc = summary.plan.find(item => item.title === 'LWC Developer');
    assert.match(lwc.reason, /Already contacted Acme/);

    const cee = await Job.findOne({ company: 'Cee' });
    assert.equal(cee.contactResolution.status, 'none');
    assert.equal(await HRContact.countDocuments({ source: 'careers_page', email: 'careers@beta.io' }), 1);
});

it('re-running never creates duplicates', async () => {
    const gmail = fakeGmail();
    const summary = await run({ dryRun: false, gmail });
    assert.equal(summary.drafted, 0);
    assert.equal(await Outreach.countDocuments({ type: 'initial' }), 2);
});

it('reply sync: draft sent from Gmail -> Applied; draft deleted -> cancelled', async () => {
    const gmail = fakeGmail();
    // Recreate the two drafts inside this fake mailbox to mirror the stored ids.
    for (const outreach of await Outreach.find({ status: 'drafted' })) {
        const created = await gmail.createDraft(Buffer.from('x').toString('base64url'));
        outreach.gmail.draftId = created.draftId;
        outreach.gmail.messageId = created.messageId;
        outreach.gmail.threadId = created.threadId;
        await outreach.save();
    }

    const acme = await Outreach.findOne({ toEmail: 'hr@acme.in' });
    const beta = await Outreach.findOne({ toEmail: 'careers@beta.io' });
    await gmail.sendDraft(acme.gmail.draftId);
    gmail.deleteDraft(beta.gmail.draftId);

    const summary = await runReplySync({ gmail, dryRun: false, now: ELEVEN_IST });
    assert.equal(summary.draftsSent, 1);
    assert.equal(summary.draftsCancelled, 1);

    const acmeAfter = await Outreach.findById(acme._id);
    assert.equal(acmeAfter.status, 'sent');
    const application = await Application.findOne({ job: acme.job });
    assert.equal(application.status, 'Applied');
    assert.ok(application.nextFollowUpAt > ELEVEN_IST);
    assert.equal((await Outreach.findById(beta._id)).status, 'cancelled');
});

it('auto mode: only outside-window guard blocks; inside window it sends; hunter tier verified; personal emails ignored', async () => {
    await Job.create(makeJob('K', { company: 'Gamma', jobUrl: 'https://gamma.dev/jobs/9', matchScore: 91 }));
    const env = { ...baseEnv, OUTREACH_MODE: 'auto', HUNTER_API_KEY: 'test-key' };

    const outside = await run({ dryRun: false, gmail: fakeGmail(), env, now: FOUR_PM_IST });
    assert.equal(outside.status, 'blocked');
    assert.ok(outside.problems.some(problem => /Outside the send window/.test(problem)));

    const gmail = fakeGmail();
    const summary = await run({ dryRun: false, gmail, env });
    assert.equal(summary.sent, 1, JSON.stringify(summary.plan));

    const gamma = await Outreach.findOne({ companyName: 'Gamma' });
    assert.equal(gamma.toEmail, 'talent@gamma.dev', 'verified generic, not low-confidence or personal');
    assert.equal(gamma.status, 'sent');
    assert.equal(gamma.contactSource, 'hunter');
    assert.equal((await Application.findOne({ job: gamma.job })).status, 'Applied');
    assert.equal(await HRContact.countDocuments({ email: 'priya.sharma@gamma.dev' }), 0);
});

it('auto mode: a guessed (pattern) address is drafted, never auto-sent', async () => {
    await Job.create(makeJob('L', { company: 'Delta', jobUrl: 'https://delta.co.in/jobs/1', matchScore: 90 }));
    const env = { ...baseEnv, OUTREACH_MODE: 'auto', HUNTER_API_KEY: 'test-key' };
    const gmail = fakeGmail();
    await run({ dryRun: false, gmail, env });

    const delta = await Outreach.findOne({ companyName: 'Delta' });
    assert.equal(delta.toEmail, 'careers@delta.co.in');
    assert.equal(delta.contactSource, 'pattern');
    assert.equal(delta.status, 'drafted');
    assert.ok(!gmail.calls.some(([name]) => name === 'sendMessage'));
});

it('daily cap counts everything sent or drafted today', async () => {
    await Job.create(makeJob('M', { company: 'Em', contactEmails: ['hr@em.in'], matchScore: 89 }));
    const usedToday = await Outreach.countDocuments({ status: { $in: ['queued', 'drafted', 'sent', 'replied', 'bounced'] } });
    const env = { ...baseEnv, OUTREACH_DAILY_CAP: usedToday };

    const summary = await run({ dryRun: false, gmail: fakeGmail(), env });
    assert.equal(summary.status, 'blocked');
    assert.ok(summary.problems.some(problem => /Daily limit/.test(problem)));
});

it('follow-up after 7 days, in the same thread, only once', async () => {
    const gmail = fakeGmail();
    const gamma = await Outreach.findOne({ companyName: 'Gamma' });
    const sent = await gmail.sendMessage(Buffer.from('x').toString('base64url'));
    gamma.gmail.threadId = sent.threadId;
    gamma.gmail.rfcMessageId = '<orig@mail.gmail.com>';
    await gamma.save();

    const later = new Date(ELEVEN_IST.getTime() + 8 * DAY);
    const env = { ...baseEnv, OUTREACH_MODE: 'auto' };
    const summary = await runOutreach({ dryRun: false, gmail, env, now: later, resolver: resolver(env), sleep: async () => {} });

    // Gamma (auto-sent) and Acme (draft later sent from Gmail) are both 8 days old.
    assert.equal(summary.followUps, 2);
    const followUp = await Outreach.findOne({ companyName: 'Gamma', type: 'follow_up' });
    assert.equal(followUp.status, 'sent');
    assert.equal(followUp.gmail.threadId, sent.threadId);
    assert.match(gmail.decoded(followUp.gmail.messageId), /^In-Reply-To: <orig@mail\.gmail\.com>$/m);

    const again = await runOutreach({ dryRun: false, gmail, env, now: later, resolver: resolver(env), sleep: async () => {} });
    assert.equal(again.followUps, 0);
});

it('reply sync: interview reply updates the application; bounce blocks the contact and trips the kill switch', async () => {
    const gmail = fakeGmail();
    const gamma = await Outreach.findOne({ companyName: 'Gamma', type: 'initial' });
    const acme = await Outreach.findOne({ toEmail: 'hr@acme.in' });

    for (const outreach of [gamma, acme]) {
        const sent = await gmail.sendMessage(Buffer.from('x').toString('base64url'));
        outreach.gmail.threadId = sent.threadId;
        outreach.gmail.labelId = 'Label_1';
        outreach.status = 'sent';
        outreach.sentAt = ELEVEN_IST;
        await outreach.save();
    }

    const after = new Date(ELEVEN_IST.getTime() + DAY);
    gmail.receive(gamma.gmail.threadId, { from: 'Talent <talent@gamma.dev>', snippet: 'Please share your availability for a technical interview this week.', at: after });
    gmail.receive(gamma.gmail.threadId, { from: 'Talent <talent@gamma.dev>', subject: 'Automatic reply: Application', at: new Date(after.getTime() - 1000) });
    gmail.receive(acme.gmail.threadId, { from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)', at: after });

    const summary = await runReplySync({ gmail, dryRun: false, now: after });
    assert.deepEqual(summary.errors, []);
    assert.equal(summary.replies, 1, JSON.stringify(summary));
    assert.equal(summary.bounces, 1);
    assert.equal(summary.autoReplies, 1);

    assert.equal((await Outreach.findById(gamma._id)).reply.classification, 'interview');
    assert.equal((await Application.findOne({ job: gamma.job })).status, 'Interview Scheduled');

    assert.equal((await Outreach.findById(acme._id)).status, 'bounced');
    const contact = await HRContact.findOne({ email: 'hr@acme.in' });
    assert.equal(contact.doNotContact, true);
    assert.equal(contact.autoSendEligible, false);

    const env = { ...baseEnv, OUTREACH_BOUNCE_KILL_SWITCH: 1, OUTREACH_DAILY_CAP: 50 };
    const blocked = await run({ dryRun: false, gmail: fakeGmail(), env, now: after });
    assert.equal(blocked.status, 'blocked');
    assert.ok(blocked.problems.some(problem => /bounced/.test(problem)));
});

it('single-job draft: ignores the score threshold, always drafts (even in auto mode), touches no other job', async () => {
    await Outreach.updateMany({ status: 'bounced' }, { $set: { 'reply.receivedAt': new Date('2026-01-01') } });
    const stretch = await Job.create(makeJob('S', {
        company: 'Stretchy', recommendation: 'Stretch Role', matchScore: 45, contactEmails: ['priya@stretchy.in']
    }));
    const other = await Job.create(makeJob('T', { company: 'Tee', contactEmails: ['hr@tee.in'], matchScore: 99 }));
    await HRContact.create({ email: 'priya@stretchy.in', companyName: 'Stretchy', domain: 'stretchy.in', source: 'manual' });

    const gmail = fakeGmail();
    const env = { ...baseEnv, OUTREACH_MODE: 'auto', OUTREACH_DAILY_CAP: 50 };
    const summary = await run({ dryRun: false, gmail, env, onlyJobId: String(stretch._id) });

    assert.equal(summary.drafted, 1);
    assert.equal(summary.sent, 0, 'never sends from the single-job action');
    assert.equal(summary.followUps, 0, 'no follow-ups processed');
    const outreach = await Outreach.findOne({ job: stretch._id });
    assert.equal(outreach.status, 'drafted');
    assert.equal(outreach.contactSource, 'manual');
    assert.equal(await Outreach.countDocuments({ job: other._id }), 0, 'other qualifying jobs untouched');
});

it('Gmail auth failure stops the run and leaves a failed record (no retry storm)', async () => {
    // Age the earlier bounce so the kill switch doesn't block this scenario.
    await Outreach.updateMany({ status: 'bounced' }, { $set: { 'reply.receivedAt': new Date('2026-01-01') } });
    await Job.create([
        makeJob('N', { company: 'En', contactEmails: ['hr@en.in'], matchScore: 88 }),
        makeJob('O', { company: 'Oh', contactEmails: ['hr@oh.in'], matchScore: 87 })
    ]);

    const gmail = fakeGmail({ failWith: Object.assign(new Error('insufficient permission'), { code: 403 }) });
    const summary = await run({ dryRun: false, gmail, env: { ...baseEnv, OUTREACH_DAILY_CAP: 50 } });

    assert.equal(summary.failed, 1, 'stopped after the first failure');
    assert.ok(summary.problems.some(problem => /reconnect Gmail/i.test(problem)));
    assert.equal(await Outreach.countDocuments({ status: 'failed' }), 1);
});
