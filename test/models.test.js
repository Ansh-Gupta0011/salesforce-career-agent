import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import {
    AgentExecution,
    Application,
    Candidate,
    HRContact,
    Job,
    Outreach,
    Skill
} from '../src/models/index.js';
import { buildFingerprint, canonicalizeUrl } from '../src/models/Job.js';
import { normalizeSkillName } from '../src/models/Skill.js';

const id = () => new mongoose.Types.ObjectId();

test('canonicalizeUrl strips tracking params, hash, www and trailing slash', () => {
    assert.equal(
        canonicalizeUrl('https://WWW.Example.com/jobs/123/?utm_source=x&b=2&a=1#top'),
        'https://example.com/jobs/123?a=1&b=2'
    );
});

test('canonicalizeUrl keeps meaningful query params', () => {
    assert.equal(
        canonicalizeUrl('https://careers.example.com/job?id=42&gclid=zzz'),
        'https://careers.example.com/job?id=42'
    );
});

test('fingerprint ignores case and punctuation', () => {
    assert.equal(
        buildFingerprint({ company: 'Acme Ltd.', title: 'Salesforce Developer', location: 'Jaipur' }),
        buildFingerprint({ company: 'acme ltd', title: 'SALESFORCE  developer', location: 'jaipur!' })
    );
});

test('Job: legacy-shaped document still validates and derives keys', async () => {
    const job = new Job({
        title: 'Salesforce Developer',
        company: 'Salesforce',
        jobUrl: 'https://careers.salesforce.com/jobs/1/?utm_source=feed'
    });

    await job.validate();

    assert.equal(job.canonicalUrl, 'https://careers.salesforce.com/jobs/1');
    assert.match(job.fingerprint, /^[a-f0-9]{40}$/);
    assert.equal(job.recommendation, 'Pending');
    assert.equal(job.status, 'new');
});

test('Job: rejects unknown recommendation and out-of-range score', () => {
    const job = new Job({
        title: 'x', company: 'y', jobUrl: 'https://a.com',
        recommendation: 'Maybe', matchScore: 140
    });

    const error = job.validateSync();
    assert.ok(error.errors.recommendation);
    assert.ok(error.errors.matchScore);
});

test('Candidate: requires experience, validates email and CTC range', async () => {
    const missing = new Candidate({}).validateSync();
    assert.ok(missing.errors.totalExperienceYears);

    // validate() (not validateSync) runs pre-validate hooks, as save() does.
    const bad = await new Candidate({
        totalExperienceYears: 2,
        email: 'not-an-email',
        expectedCtc: { minLpa: 6, maxLpa: 5 }
    }).validate().catch(error => error);

    assert.ok(bad.errors.email);
    assert.ok(bad.errors.expectedCtc);

    await new Candidate({ totalExperienceYears: 1.8, expectedCtc: { minLpa: 5, maxLpa: 6 } }).validate();
});

test('Skill: normalizedName is derived from name', async () => {
    const skill = new Skill({ candidate: id(), name: '  Lightning Web Components ' });
    await skill.validate();
    assert.equal(skill.normalizedName, 'lightning web components');
    assert.equal(normalizeSkillName('C#/.NET'), 'c# .net');
});

test('Application: rejects invalid status', () => {
    const error = new Application({ job: id(), candidate: id(), status: 'Ghosted' }).validateSync();
    assert.ok(error.errors.status);
});

test('HRContact: auto-send eligibility follows tier rules', () => {
    const base = { companyName: 'Acme', domain: 'acme.com' };

    const fromJd = new HRContact({ ...base, email: 'hr@acme.com', source: 'job_description' });
    const guessed = new HRContact({ ...base, email: 'careers@acme.com', source: 'pattern', verification: { status: 'valid' } });
    const hunterLow = new HRContact({ ...base, email: 'a@acme.com', source: 'hunter', sourceConfidence: 60, verification: { status: 'valid' } });
    const hunterHigh = new HRContact({ ...base, email: 'b@acme.com', source: 'hunter', sourceConfidence: 92, verification: { status: 'valid' } });
    const bounced = new HRContact({ ...base, email: 'c@acme.com', source: 'job_description', bounceCount: 1 });

    assert.equal(fromJd.autoSendEligible, true);
    assert.equal(guessed.autoSendEligible, false, 'pattern guesses are draft-only');
    assert.equal(hunterLow.autoSendEligible, false);
    assert.equal(hunterHigh.autoSendEligible, true);
    assert.equal(bounced.autoSendEligible, false);
});

test('Outreach: requires mode, subject, body and contact', () => {
    const error = new Outreach({ job: id(), companyName: 'Acme', toEmail: 'hr@acme.com' }).validateSync();
    for (const field of ['mode', 'subject', 'bodyText', 'hrContact']) {
        assert.ok(error.errors[field], `${field} should be required`);
    }
});

test('AgentExecution: recordError stores failures', () => {
    const run = new AgentExecution({ agent: 'discovery' });
    run.recordError(new Error('timeout'), { source: 'adzuna' });
    assert.equal(run.failures.length, 1);
    assert.equal(run.failures[0].message, 'timeout');
    assert.equal(run.validateSync(), undefined);
});
