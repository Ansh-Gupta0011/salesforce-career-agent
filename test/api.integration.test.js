import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';

/*
 * Dashboard API end-to-end against a SEPARATE test database and a temp
 * CV folder. Deterministic only (never calls a real LLM).
 */

const TEST_URI = (process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test')
    .replace(/-test$/, '-api-test');
process.env.MONGODB_URI ||= TEST_URI;
process.env.CV_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-test-'));
process.env.LLM_PROVIDER = 'none';

const { createApp } = await import('../src/app.js');
const { Candidate, Skill, Job } = await import('../src/models/index.js');
const { analyzeJob } = await import('../src/intelligence/analyzeJob.js');
const { toJobUpdate } = await import('../src/services/analysis/analysisAgent.js');
const { baselineContext } = await import('../src/services/analysis/candidateContext.js');
const { baselineProfile, baselineSkills } = await import('../src/config/candidateBaseline.js');
const { syntheticJds } = await import('./fixtures/synthetic-dev-jds.js');

let available = true;
let server;
let base;

try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) throw new Error('Refusing non-test database');
    await mongoose.connection.dropDatabase();
    await Skill.syncIndexes();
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
    fs.rmSync(process.env.CV_UPLOAD_DIR, { recursive: true, force: true });
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);

const CLIENT = { 'x-requested-with': 'career-agent' };
const get = async url => {
    const res = await fetch(`${base}${url}`);
    return { status: res.status, body: await res.json().catch(() => null), res };
};
const send = async (method, url, body, headers = {}) => {
    const res = await fetch(`${base}${url}`, {
        method,
        headers: { 'content-type': 'application/json', ...CLIENT, ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, body: await res.json().catch(() => null) };
};

it('setup: candidate, skills and analyzed jobs', async () => {
    const { profileVersion, ...profile } = baselineProfile;
    const candidate = await Candidate.create(profile);
    await Skill.insertMany(baselineSkills.map(([name, category, aliases]) => ({ candidate: candidate._id, name, category, aliases, normalizedName: name.toLowerCase() })));

    const context = baselineContext();
    for (const [index, jd] of syntheticJds.entries()) {
        const job = {
            title: jd.title, company: index % 2 ? 'Beta (India) Pvt' : 'Acme', location: jd.location,
            jobUrl: `https://t.co/${jd.id}`, description: jd.description, experience: jd.experience,
            workMode: jd.workMode || 'Unknown', source: 'Test', postedAt: new Date(Date.now() - index * 86400000)
        };
        const analysis = analyzeJob(job, context);
        await Job.create({ ...job, ...toJobUpdate(analysis), analysis: { ...toJobUpdate(analysis).analysis, candidateProfileVersion: 1 } });
    }
    await Job.create({ title: 'Closed Salesforce Developer', company: 'Gone', jobUrl: 'https://t.co/closed', source: 'Test', isActive: false, recommendation: 'Strong Match' });
});

// ---------- jobs ----------

it('GET /api/jobs: newest first by default (posted date, else date found)', async () => {
    const { body } = await get('/api/jobs?limit=100');
    const dateOf = job => new Date(job.postedAt || job.firstSeenAt).getTime();
    assert.ok(body.jobs.every((job, i, all) => i === 0 || dateOf(all[i - 1]) >= dateOf(job)), 'newest first');
    assert.equal(body.jobs[0].description, undefined, 'no full description in cards');
    assert.equal(body.jobs[0].jobDate, undefined, 'helper field not leaked');
});

it('GET /api/jobs?sort=score: active only by default, sorted by score, card projection', async () => {
    const { status, body } = await get('/api/jobs?limit=100&sort=score');
    assert.equal(status, 200);
    assert.equal(body.count, syntheticJds.length);
    assert.ok(!body.jobs.some(job => job.title.startsWith('Closed')));
    assert.ok(body.jobs.every((job, i, all) => i === 0 || all[i - 1].matchScore >= job.matchScore));
    assert.equal(body.jobs[0].description, undefined, 'no full description in cards');
});

it('GET /api/jobs: filters combine (recommendation, maxExperience keeps unverified, q, location)', async () => {
    const strong = await get('/api/jobs?recommendation=Strong%20Match');
    assert.ok(strong.body.count >= 1);
    assert.ok(strong.body.jobs.every(job => job.recommendation === 'Strong Match'));

    const exp = await get('/api/jobs?maxExperience=2&limit=100');
    assert.ok(exp.body.jobs.every(job => job.requiredExperience?.overallMinYears == null || job.requiredExperience.overallMinYears <= 2));
    assert.ok(exp.body.jobs.some(job => job.requiredExperience?.overallMinYears == null), 'unverified kept');

    const jaipur = await get('/api/jobs?location=jaipur&limit=100');
    assert.ok(jaipur.body.jobs.every(job => /jaipur/i.test(job.location)));

    // Regex metacharacters are escaped, not interpreted.
    const paren = await get(`/api/jobs?company=${encodeURIComponent('Beta (India)')}`);
    assert.ok(paren.body.count >= 1);
    const evil = await get(`/api/jobs?q=${encodeURIComponent('.*')}`);
    assert.equal(evil.body.count, 0);
});

it('GET /api/jobs: pagination and closed jobs on request', async () => {
    const page = await get('/api/jobs?limit=3&page=2');
    assert.equal(page.body.jobs.length, 3);
    assert.equal(page.body.pages, Math.ceil(syntheticJds.length / 3));

    const all = await get('/api/jobs?includeClosed=true&limit=100');
    assert.equal(all.body.count, syntheticJds.length + 1);
});

it('GET /api/jobs: invalid filters are rejected with 400', async () => {
    assert.equal((await get('/api/jobs?recommendation=Amazing')).status, 400);
    assert.equal((await get('/api/jobs?limit=5000')).status, 400);
    assert.equal((await get('/api/jobs?sort=random')).status, 400);
});

it('GET /api/jobs/facets and /api/jobs/:id', async () => {
    const facets = await get('/api/jobs/facets');
    assert.ok(facets.body.companies.includes('Acme'));
    assert.ok(facets.body.roleCategories.includes('Salesforce Developer'));

    const { body: list } = await get('/api/jobs?limit=1');
    const detail = await get(`/api/jobs/${list.jobs[0]._id}`);
    assert.equal(detail.status, 200);
    assert.ok(detail.body.job.description.length > 0);
    assert.ok(detail.body.job.analysis.breakdown);
    assert.equal(detail.body.application, null);

    assert.equal((await get('/api/jobs/not-an-id')).status, 400);
    assert.equal((await get(`/api/jobs/${new mongoose.Types.ObjectId()}`)).status, 404);
});

// ---------- stats ----------

it('GET /api/stats: counts per recommendation for active jobs', async () => {
    const { body } = await get('/api/stats');
    const total = Object.values(body.jobs.byRecommendation).reduce((a, b) => a + b, 0);
    assert.equal(total, syntheticJds.length);
    assert.equal(body.jobs.all, syntheticJds.length + 1);
    assert.equal(body.applications.Applied, 0);
});

// ---------- candidate ----------

it('profile: read, update (version bump), validation', async () => {
    const before = await get('/api/candidate');
    assert.equal(before.body.skills.length, baselineSkills.length);
    const version = before.body.candidate.profileVersion;

    const updated = await send('PUT', '/api/candidate', { totalExperienceYears: 2, preferredLocations: ['Jaipur', 'Remote India', 'Pune'] });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.candidate.profileVersion, version + 1);

    const nameOnly = await send('PUT', '/api/candidate', { fullName: 'Test User' });
    assert.equal(nameOnly.body.candidate.profileVersion, version + 1, 'name change does not trigger re-scoring');

    assert.equal((await send('PUT', '/api/candidate', { totalExperienceYears: -1 })).status, 400);
    assert.equal((await send('PUT', '/api/candidate', { isActive: false })).status, 400, 'unknown fields rejected');
    assert.equal((await send('PUT', '/api/candidate', { expectedCtc: { minLpa: 7, maxLpa: 5 } })).status, 400);
});

it('skills: add, duplicate 409, edit, delete — each bumps the profile version', async () => {
    const start = (await get('/api/candidate')).body.candidate.profileVersion;

    const added = await send('POST', '/api/candidate/skills', { name: 'Apex Testing', category: 'Programming', proficiency: 'Intermediate' });
    assert.equal(added.status, 201);

    assert.equal((await send('POST', '/api/candidate/skills', { name: 'apex testing' })).status, 409);

    const edited = await send('PATCH', `/api/candidate/skills/${added.body.skill._id}`, { proficiency: 'Advanced' });
    assert.equal(edited.body.skill.proficiency, 'Advanced');

    assert.equal((await send('DELETE', `/api/candidate/skills/${added.body.skill._id}`)).status, 200);
    assert.equal((await send('DELETE', `/api/candidate/skills/${added.body.skill._id}`)).status, 404);

    assert.equal((await get('/api/candidate')).body.candidate.profileVersion, start + 3);
});

it('CV upload: rejects non-PDF and oversize, stores PDF privately, downloads it', async () => {
    const upload = (body, type = 'application/pdf') => fetch(`${base}/api/candidate/cv`, {
        method: 'POST', headers: { 'content-type': type, 'x-file-name': '../../etc/passwd My CV.pdf', ...CLIENT }, body
    });

    assert.equal((await upload(Buffer.from('hello world'))).status, 400);
    assert.equal((await upload(Buffer.alloc(6 * 1024 * 1024, 1))).status, 413);

    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('fake but well-formed enough for storage')]);
    const res = await upload(pdf);
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.cv.storagePath, undefined, 'server path never exposed');
    assert.doesNotMatch(body.cv.fileName, /\//, 'path separators stripped from display name');

    const files = fs.readdirSync(process.env.CV_UPLOAD_DIR);
    assert.equal(files.length, 1);
    assert.equal(fs.statSync(path.join(process.env.CV_UPLOAD_DIR, files[0])).mode & 0o777, 0o600);

    const download = await fetch(`${base}/api/candidate/cv`);
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);
});

// ---------- re-score ----------

it('analysis status reports stale jobs; rescore updates them', async () => {
    const status = await get('/api/analysis/status');
    assert.ok(status.body.staleJobs >= syntheticJds.length, 'profile changed -> all jobs stale');

    const rescore = await send('POST', '/api/analysis/rescore');
    assert.equal(rescore.status, 200);
    assert.ok(rescore.body.analyzed >= syntheticJds.length);

    assert.equal((await get('/api/analysis/status')).body.staleJobs, 0);
});

// ---------- CSRF guard ----------

it('writes without the client header or from another origin are refused', async () => {
    const noHeader = await fetch(`${base}/api/analysis/rescore`, { method: 'POST' });
    assert.equal(noHeader.status, 403);

    const evil = await send('PUT', '/api/candidate', { fullName: 'pwned' }, { origin: 'https://evil.example' });
    assert.equal(evil.status, 403);

    const local = await send('PUT', '/api/candidate', { fullName: 'ok' }, { origin: 'http://localhost:5173' });
    assert.equal(local.status, 200);

    assert.equal((await get('/api/jobs')).status, 200, 'reads need no header');
});
