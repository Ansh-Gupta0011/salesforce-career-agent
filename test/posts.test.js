import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';

/*
 * "Apply from a hiring post": parser (unit) + post -> job -> Gmail draft (integration,
 * SEPARATE test database, simulated Gmail). The posts below are written in the style
 * of typical Indian LinkedIn hiring posts; they are not copies of real posts.
 */

const TEST_URI = (process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test')
    .replace(/-test$/, '-posts-test');
process.env.MONGODB_URI ||= TEST_URI;
process.env.LLM_PROVIDER = 'none';

const { parsePost, postJobUrl, isSocialUrl } = await import('../src/services/posts/postParser.js');
const { previewPost, draftFromPost, parseInput } = await import('../src/services/posts/postOutreach.js');
const { Candidate, Skill, Job, Outreach, HRContact, Application } = await import('../src/models/index.js');
const { baselineProfile, baselineSkills } = await import('../src/config/candidateBaseline.js');
const { createContactResolver } = await import('../src/services/contacts/contactResolver.js');
const { fakeGmail, fakeHttp } = await import('./fixtures/fakeGmail.js');

const POST_A = `We're hiring! 🚀
Position: Salesforce Developer
Company: Nimbus Cloud Labs
Experience: 1-3 years
Location: Jaipur (Hybrid)
Skills: Apex, LWC, SOQL, Triggers, REST API
Interested candidates can share their CV at talent@nimbuscloud.in
#salesforce #hiring #jaipurjobs`;

const POST_B = `Urgent opening for Senior Salesforce Developer at Bluepeak Technologies
7+ years of hands-on Apex and LWC required. Remote.
Send resumes to priya.hr@gmail.com or careers@bluepeak.io`;

const POST_NO_EMAIL = 'Hiring Salesforce Admin in Pune, 2-4 years. DM me or apply via the link in comments.';

// ---------- parser ----------

test('parser: role, company, location, experience, emails from a typical post', () => {
    const parsed = parsePost({ text: POST_A, url: 'https://www.linkedin.com/posts/someone_hiring-activity-7260000000000000000-AbCd?utm_source=share' });
    assert.equal(parsed.title, 'Salesforce Developer');
    assert.equal(parsed.company, 'Nimbus Cloud Labs');
    assert.match(parsed.location, /Jaipur/);
    assert.equal(parsed.experience, '1-3 years');
    assert.deepEqual(parsed.emails, ['talent@nimbuscloud.in']);
    assert.equal(parsed.isLinkedIn, true);
    assert.equal(parsed.jobUrl, 'https://www.linkedin.com/posts/someone_hiring-activity-7260000000000000000-AbCd', 'tracking params dropped');
});

test('parser: "at Company", several emails, remote; no invention when nothing is there', () => {
    const b = parsePost({ text: POST_B });
    assert.equal(b.title, 'Senior Salesforce Developer');
    assert.equal(b.company, 'Bluepeak Technologies');
    assert.deepEqual(b.emails, ['priya.hr@gmail.com', 'careers@bluepeak.io']);
    assert.match(b.location, /Remote/);

    const none = parsePost({ text: POST_NO_EMAIL });
    assert.deepEqual(none.emails, []);
    assert.equal(none.company, '');
    assert.match(none.jobUrl, /^urn:post:[a-f0-9]{16}$/, 'no link -> stable id from the text');
});

test('parser: company falls back to the email domain, never to a free-mail provider', () => {
    assert.equal(parsePost({ text: 'Hiring a Salesforce Developer. Mail hr@acmesoft.co.in' }).company, 'Acmesoft');
    assert.equal(parsePost({ text: 'Hiring a Salesforce Developer. Mail recruiter@gmail.com' }).company, '');
});

test('social links are never fetched; post URLs are cleaned', () => {
    assert.equal(isSocialUrl('https://www.linkedin.com/feed/update/urn:li:activity:1/'), true);
    assert.equal(isSocialUrl('https://careers.acme.in/jobs/1'), false);
    assert.equal(postJobUrl('https://x.in/jobs/1/?ref=abc#top', ''), 'https://x.in/jobs/1');
});

test('input validation rejects unknown fields', () => {
    assert.throws(() => parseInput({ text: 'x', send: true }), /Unrecognized|unrecognized/);
});

// ---------- integration ----------

let available = true;
try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) throw new Error('Refusing non-test database');
    await mongoose.connection.dropDatabase();
    await Promise.all([Outreach.syncIndexes(), HRContact.syncIndexes(), Application.syncIndexes(), Job.syncIndexes()]);
} catch (error) {
    if (/Refusing/.test(error.message)) throw error;
    available = false;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'posts-test-'));
const cvPath = path.join(tmp, 'cv.pdf');
fs.writeFileSync(cvPath, Buffer.from('%PDF-1.4 cv'));

test.after(async () => {
    if (available) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(tmp, { recursive: true, force: true });
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);

const env = {
    TZ: 'Asia/Kolkata', OUTREACH_MODE: 'auto', OUTREACH_DAILY_CAP: 10, OUTREACH_SEND_WINDOW: '10:00-13:00',
    OUTREACH_BOUNCE_KILL_SWITCH: 2, OUTREACH_COMPANY_COOLDOWN_DAYS: 60, OUTREACH_RECOMMENDATIONS: 'Strong Match',
    OUTREACH_MIN_SCORE: 90, OUTREACH_FOLLOW_UP_DAYS: 7, OUTREACH_GAP_MINUTES: '3-8', GMAIL_LABEL_NAME: 'Apply in Companies', CONTACT_LOOKUPS_PER_RUN: 0
};
const NOW = new Date('2026-11-16T05:30:00Z');
const deps = gmail => ({
    gmail, env, now: NOW, sleep: async () => {},
    http: fakeHttp({}),
    resolver: createContactResolver({ http: fakeHttp({}), env, dns: { resolveMx: async () => [] }, now: () => NOW })
});

it('setup', async () => {
    const { profileVersion, ...profile } = baselineProfile;
    const candidate = await Candidate.create({ ...profile, fullName: 'Test Candidate', phone: '+91 90000 00000', noticePeriodDays: 30, cv: { fileName: 'Test_CV.pdf', storagePath: cvPath, sizeBytes: 11, sha256: 'a'.repeat(64) } });
    await Skill.insertMany(baselineSkills.map(([name, category, aliases]) => ({ candidate: candidate._id, name, category, aliases, normalizedName: name.toLowerCase() })));
});

it('preview: parses, scores, warns; writes nothing', async () => {
    const preview = await previewPost(parseInput({ url: 'https://www.linkedin.com/posts/a_hiring-activity-1', text: POST_A }), { http: fakeHttp({}) });
    assert.equal(preview.email, 'talent@nimbuscloud.in');
    assert.equal(preview.source, 'LinkedIn post');
    assert.ok(['Strong Match', 'Possible Match'].includes(preview.recommendation));
    assert.equal(await Job.countDocuments(), 0);

    const several = await previewPost(parseInput({ text: POST_B }), { http: fakeHttp({}) });
    assert.ok(several.warnings.some(warning => /Several emails/.test(warning)));
    assert.ok(several.warnings.some(warning => /Not Suitable/.test(warning)), '7+ years is flagged');

    const none = await previewPost(parseInput({ text: POST_NO_EMAIL }), { http: fakeHttp({}) });
    assert.ok(none.warnings.some(warning => /No email address/.test(warning)));
});

it('preview: a LinkedIn link without text is refused (never fetched); other links are fetched', async () => {
    await assert.rejects(previewPost(parseInput({ url: 'https://www.linkedin.com/posts/a_activity-2' }), { http: fakeHttp({}) }), error => error.status === 422);

    const http = fakeHttp({ 'https://jobs.acme.in/sf': '<html><main><h1>Salesforce Developer</h1><p>2+ years Apex. Mail <a href="mailto:hr@acme.in">us</a></p></main></html>' });
    const preview = await previewPost(parseInput({ url: 'https://jobs.acme.in/sf' }), { http });
    assert.deepEqual(preview.emails, ['hr@acme.in']);
});

it('draft: creates the job, the contact and ONE Gmail draft (never sends, even in auto mode), human wording', async () => {
    const gmail = fakeGmail();
    const result = await draftFromPost(parseInput({
        url: 'https://www.linkedin.com/posts/a_hiring-activity-1?utm_source=share', text: POST_A,
        email: 'talent@nimbuscloud.in', recruiterName: 'Neha Jain'
    }), deps(gmail));

    assert.equal(result.status, 'drafted', result.message);
    assert.ok(!gmail.calls.some(([name]) => name === 'sendMessage'), 'never sends from a post');

    const outreach = await Outreach.findById(result.outreachId);
    assert.equal(outreach.toEmail, 'talent@nimbuscloud.in');
    const raw = gmail.decoded(outreach.gmail.messageId);
    assert.match(raw, /filename="Test_CV.pdf"/);
    assert.match(outreach.bodyText, /^Hi Neha,/);
    assert.match(outreach.bodyText, /LinkedIn post/);
    assert.match(outreach.bodyText, /Nimbus Cloud Labs/);
    assert.match(outreach.bodyText, /nearly 2 years/);

    const job = await Job.findById(result.jobId);
    assert.equal(job.source, 'LinkedIn post');
    assert.equal(job.jobUrl, 'https://www.linkedin.com/posts/a_hiring-activity-1');
    assert.equal((await HRContact.findOne({ email: 'talent@nimbuscloud.in' })).source, 'job_description');
    assert.equal((await Application.findOne({ job: job._id })).status, 'Shortlisted');
});

it('draft: the same post again does not create a second email', async () => {
    const result = await draftFromPost(parseInput({ url: 'https://www.linkedin.com/posts/a_hiring-activity-1', text: POST_A, email: 'talent@nimbuscloud.in' }), deps(fakeGmail()));
    assert.equal(result.status, 'exists');
    assert.equal(await Outreach.countDocuments(), 1);
});

it('draft: works below the usual score threshold and for an unknown company; a typed email is "manual"', async () => {
    const result = await draftFromPost(parseInput({ text: POST_NO_EMAIL, email: 'me.recruiter@outlook.com' }), deps(fakeGmail()));
    assert.equal(result.status, 'drafted', result.message);
    assert.equal((await HRContact.findOne({ email: 'me.recruiter@outlook.com' })).source, 'manual');
    const outreach = await Outreach.findById(result.outreachId);
    assert.doesNotMatch(outreach.bodyText, /Unknown company/);
});

it('draft: refuses a missing email, and a bounced/blocked address', async () => {
    await assert.rejects(draftFromPost(parseInput({ text: POST_A }), deps(fakeGmail())), error => error.status === 400);
    await HRContact.create({ email: 'blocked@acme.in', companyName: 'Acme', domain: 'acme.in', source: 'manual', doNotContact: true });
    await assert.rejects(draftFromPost(parseInput({ text: POST_B, email: 'blocked@acme.in' }), deps(fakeGmail())), error => error.status === 409);
});

it('draft: blocked without Gmail or an incomplete profile (nothing sent)', async () => {
    const result = await draftFromPost(parseInput({ text: `${POST_B} new`, email: 'careers@bluepeak.io' }), { ...deps(null), gmail: null });
    assert.equal(result.status, 'blocked');
    assert.match(result.message, /Connect Gmail/);
});
