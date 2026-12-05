import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';

/*
 * Extension endpoints + pairing key + CSRF rules, against a SEPARATE test DB.
 */

const TOKEN = 'b'.repeat(64);
const TEST_URI = (process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test')
    .replace(/-test$/, '-extension-test');
process.env.MONGODB_URI ||= TEST_URI;
process.env.EXTENSION_TOKEN = TOKEN;
process.env.LLM_PROVIDER = 'none';

const { createApp } = await import('../src/app.js');
const { Candidate, Skill, Job, Application } = await import('../src/models/index.js');
const { baselineProfile, baselineSkills } = await import('../src/config/candidateBaseline.js');

let available = true;
let server;
let base;

try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) throw new Error('Refusing non-test database');
    await mongoose.connection.dropDatabase();
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
} catch (error) {
    if (/Refusing/.test(error.message)) throw error;
    available = false;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-test-'));
const cvPath = path.join(tmp, 'cv.pdf');
fs.writeFileSync(cvPath, Buffer.from('%PDF-1.4 cv bytes'));

test.after(async () => {
    server?.close();
    if (available) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(tmp, { recursive: true, force: true });
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);

const EXT_ORIGIN = `chrome-extension://${'a'.repeat(32)}`;
const extGet = (url, token = TOKEN) => fetch(`${base}${url}`, { headers: { 'X-Extension-Token': token, Origin: EXT_ORIGIN } });
const extPost = (url, body, token = TOKEN) => fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'X-Extension-Token': token, Origin: EXT_ORIGIN, 'X-Requested-With': 'career-agent', 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
});

let linkedinJob;

it('setup', async () => {
    const { profileVersion, ...profile } = baselineProfile;
    const candidate = await Candidate.create({
        ...profile, fullName: 'Test Candidate', phone: '+91 98765 43210', email: 'me@gmail.com', noticePeriodDays: 30,
        cv: { fileName: 'Test_CV.pdf', storagePath: cvPath, sizeBytes: 17, sha256: 'c'.repeat(64) }
    });
    await Skill.insertMany(baselineSkills.map(([name, category, aliases]) => ({ candidate: candidate._id, name, category, aliases, normalizedName: name.toLowerCase() })));

    linkedinJob = await Job.create({
        title: 'Salesforce Developer', company: 'Acme', jobUrl: 'https://www.linkedin.com/jobs/view/4012345678/',
        source: 'LinkedIn (Gmail alert)', sourceJobId: '4012345678', recommendation: 'Strong Match', matchScore: 88,
        analysis: { roleCategory: 'Salesforce Developer', matchedMandatorySkills: ['Apex', 'SOQL'], missingMandatorySkills: ['Platform Developer I Certification'] }
    });
    await Job.create({
        title: 'LWC Developer', company: 'Beta', jobUrl: 'https://www.naukri.com/job-listings-lwc-developer-beta-jaipur-1-to-3-years-101125099999',
        source: 'Naukri (Gmail alert)', sourceJobId: 'lwc-developer-beta-jaipur-1-to-3-years-101125099999', recommendation: 'Possible Match', matchScore: 74
    });
});

it('pairing key is required for every extension endpoint', async () => {
    assert.equal((await fetch(`${base}/api/extension/profile`)).status, 401);
    assert.equal((await extGet('/api/extension/profile', 'c'.repeat(64))).status, 401);
    assert.equal((await extGet('/api/extension/cv', 'short')).status, 401);
});

it('profile: autofill facts from the profile, no CV path or secrets', async () => {
    const res = await extGet('/api/extension/profile');
    const { profile } = await res.json();

    assert.equal(profile.firstName, 'Test');
    assert.equal(profile.lastName, 'Candidate');
    assert.equal(profile.city, 'Jaipur', 'first non-remote preferred location');
    assert.equal(profile.totalExperienceYears, 1.8);
    assert.equal(profile.hasCv, true);
    assert.equal(profile.coverNote, null, 'no job context -> no cover note');
    assert.equal(JSON.stringify(profile).includes(cvPath), false);
});

it('profile with a matched job includes a validated cover note', async () => {
    const res = await extGet(`/api/extension/profile?url=${encodeURIComponent('https://www.linkedin.com/jobs/view/4012345678/?trk=abc')}`);
    const { profile } = await res.json();
    assert.match(profile.coverNote, /Salesforce Developer[^\n]*Acme/);
    assert.match(profile.coverNote, /Apex and SOQL/);
    assert.doesNotMatch(profile.coverNote, /Dear Hiring Team/);
});

it('match: LinkedIn view URL, LinkedIn search panel (currentJobId), Naukri listing, unknown page', async () => {
    const match = async url => (await (await extGet(`/api/extension/match?url=${encodeURIComponent(url)}`)).json()).job;

    assert.equal((await match('https://www.linkedin.com/jobs/view/4012345678/?refId=x')).company, 'Acme');
    assert.equal((await match('https://www.linkedin.com/jobs/search/?currentJobId=4012345678&keywords=salesforce')).company, 'Acme');
    assert.equal((await match('https://www.naukri.com/job-listings-lwc-developer-beta-jaipur-1-to-3-years-101125099999?src=jobsearch')).company, 'Beta');
    assert.equal(await match('https://www.linkedin.com/jobs/view/999999999/'), null);
    assert.equal(await match('not a url'), null);
});

it('CV download for "Attach CV"', async () => {
    const body = await (await extGet('/api/extension/cv')).json();
    assert.equal(body.fileName, 'Test_CV.pdf');
    assert.equal(Buffer.from(body.base64, 'base64').toString(), '%PDF-1.4 cv bytes');
});

it('mark applied from the extension (needs key + client header); other extensions are refused', async () => {
    const ok = await extPost('/api/applications', { jobId: String(linkedinJob._id), status: 'Applied', channel: 'Portal' });
    assert.equal(ok.status, 200);
    const application = await Application.findOne({ job: linkedinJob._id });
    assert.equal(application.status, 'Applied');
    assert.equal(application.channel, 'Portal');

    const wrongKey = await extPost('/api/applications', { jobId: String(linkedinJob._id), status: 'Rejected' }, 'd'.repeat(64));
    assert.equal(wrongKey.status, 403, 'a different extension without the key is treated as cross-origin');
});

it('save a new job from the page, then mark it applied', async () => {
    const saved = await extPost('/api/jobs', {
        title: 'Salesforce Developer', company: 'Unknown company', jobUrl: 'https://careers.gamma.dev/jobs/77',
        description: 'Requirements\n• 1+ years Apex and LWC.', source: 'Manual (extension)'
    });
    assert.equal(saved.status, 200);
    const { job } = await saved.json();
    assert.ok(job.recommendation && job.recommendation !== 'Pending', 'analyzed on save');

    assert.equal(job.source, 'Manual (extension)');
    assert.equal((await extPost('/api/applications', { jobId: job._id, status: 'Applied', channel: 'Portal' })).status, 200);

    // Regression: saving without a source still defaults to "Manual".
    const plain = await extPost('/api/jobs', { title: 'Apex Developer', company: 'Delta', jobUrl: 'https://delta.in/jobs/1', description: '1+ years Apex.' });
    assert.equal((await plain.json()).job.source, 'Manual');
});
