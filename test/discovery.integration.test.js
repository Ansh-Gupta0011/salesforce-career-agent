import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

/*
 * Integration tests for dedupe + expiry against a SEPARATE local database.
 * The DB name must end in "-test"; it is dropped before and after.
 * Skipped automatically if MongoDB isn't reachable.
 */

const TEST_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test';
process.env.MONGODB_URI ||= TEST_URI;

const { default: Job } = await import('../src/models/Job.js');
const { default: AgentExecution } = await import('../src/models/AgentExecution.js');
const { runDiscovery } = await import('../src/services/discovery/discoveryAgent.js');

let available = true;

try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) {
        throw new Error(`Refusing to run against non-test database "${mongoose.connection.name}"`);
    }
    await mongoose.connection.dropDatabase();
    await Job.syncIndexes();
} catch (error) {
    if (/Refusing/.test(error.message)) throw error;
    available = false;
}

test.after(async () => {
    if (available) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);

const env = { DISCOVERY_STALE_DAYS: 30 };
const DESC = 'Required: 2+ years Apex, LWC and SOQL. Send CV to talent@acme.in';

function fakeCollector(name, items, { complete = false, source = name } = {}) {
    return {
        name,
        label: source,
        isEnabled: () => ({ enabled: true }),
        fetch: async () => ({ items, completeScopes: complete ? [{ source }] : [] }),
        normalize: item => ({ source, company: 'Acme', location: 'Jaipur', description: DESC, ...item })
    };
}

const run = (collectors, options = {}) =>
    runDiscovery({ dryRun: false, collectors, env, http: {}, ...options });

it('dry run writes nothing (no jobs, no execution log)', async () => {
    const summary = await runDiscovery({
        dryRun: true,
        collectors: [fakeCollector('alpha', [{ title: 'Salesforce Developer', jobUrl: 'https://a.com/1', sourceJobId: '1' }])],
        env,
        http: {}
    });

    assert.equal(summary.totals.inserted, 1);
    assert.equal(await Job.countDocuments(), 0);
    assert.equal(await AgentExecution.countDocuments(), 0);
});

it('inserts new jobs with derived fields and logs an execution', async () => {
    const summary = await run([fakeCollector('alpha', [
        { title: 'Salesforce Developer', jobUrl: 'https://a.com/jobs/1?utm_source=x', sourceJobId: '1' }
    ])]);

    assert.equal(summary.status, 'success');
    assert.equal(summary.totals.inserted, 1);

    const job = await Job.findOne({ sourceJobId: '1' });
    assert.equal(job.canonicalUrl, 'https://a.com/jobs/1');
    assert.deepEqual([...job.contactEmails], ['talent@acme.in']);
    assert.equal(job.needsAnalysis, true);
    assert.equal(job.recommendation, 'Pending');
    assert.equal(job.sources.length, 1);

    const execution = await AgentExecution.findOne({ agent: 'discovery' });
    assert.equal(execution.status, 'success');
});

it('re-running the same data changes nothing', async () => {
    const summary = await run([fakeCollector('alpha', [
        { title: 'Salesforce Developer', jobUrl: 'https://a.com/jobs/1', sourceJobId: '1' }
    ])]);

    assert.equal(summary.totals.inserted, 0);
    assert.equal(summary.totals.unchanged, 1);
    assert.equal(await Job.countDocuments(), 1);
});

it('same source + same title/location but different requisition IDs stay separate', async () => {
    await run([fakeCollector('salesforce-like', [
        { title: 'Senior Technical Consultant', jobUrl: 'https://sf.com/JR347355', sourceJobId: 'JR347355' },
        { title: 'Senior Technical Consultant', jobUrl: 'https://sf.com/JR362083', sourceJobId: 'JR362083' }
    ])]);

    assert.equal(await Job.countDocuments({ title: 'Senior Technical Consultant' }), 2);
});

it('in-batch duplicates (same job from two queries) are collapsed', async () => {
    const summary = await run([fakeCollector('beta', [
        { title: 'LWC Developer', jobUrl: 'https://b.com/9', sourceJobId: '9' },
        { title: 'LWC Developer', jobUrl: 'https://b.com/9', sourceJobId: '9' }
    ])]);

    assert.equal(summary.totals.duplicatesInBatch, 1);
    assert.equal(await Job.countDocuments({ sourceJobId: '9' }), 1);
});

it('same job on a different source is linked, and a full description upgrades a snippet', async () => {
    await run([fakeCollector('snippet-site', [{
        title: 'Apex Developer', jobUrl: 'https://snip.com/7', sourceJobId: '7',
        description: 'Apex…', descriptionComplete: false
    }])]);

    const summary = await run([fakeCollector('full-site', [{
        title: 'Apex Developer', jobUrl: 'https://full.com/abc', sourceJobId: 'abc',
        description: DESC, descriptionComplete: true
    }])]);

    assert.equal(summary.totals.linkedCrossSource, 1);
    assert.equal(summary.totals.inserted, 0);

    const jobs = await Job.find({ title: 'Apex Developer' });
    assert.equal(jobs.length, 1);
    assert.deepEqual(jobs[0].sources.map(source => source.source).sort(), ['full-site', 'snippet-site']);
    assert.equal(jobs[0].description, DESC);
    assert.equal(jobs[0].descriptionComplete, true);
});

it('legacy record (no sourceJobId/canonicalUrl) is matched by jobUrl, not duplicated', async () => {
    await Job.collection.insertOne({
        title: 'Legacy Salesforce Developer', company: 'Salesforce', location: 'India - Hyderabad',
        jobUrl: 'https://legacy.com/JR1', description: 'old', source: 'legacy-src', status: 'shortlisted',
        matchScore: 77, createdAt: new Date(), updatedAt: new Date()
    });

    const summary = await run([fakeCollector('legacy-src', [{
        title: 'Legacy Salesforce Developer', company: 'Salesforce', location: 'India - Hyderabad',
        jobUrl: 'https://legacy.com/JR1', sourceJobId: 'JR1'
    }])]);

    assert.equal(summary.totals.updated, 1);
    const job = await Job.findOne({ jobUrl: 'https://legacy.com/JR1' });
    assert.equal(job.sourceJobId, 'JR1');
    assert.equal(job.status, 'shortlisted', 'user status preserved');
    assert.equal(job.matchScore, 77, 'score untouched until re-analysis');
    assert.equal(job.needsAnalysis, true, 'description changed -> re-analyze');
});

it('authoritative source closes jobs that disappeared, and reopens them if they return', async () => {
    const listing = Array.from({ length: 4 }, (_, i) => ({
        title: `Salesforce Engineer ${i}`, jobUrl: `https://auth.com/${i}`, sourceJobId: `A${i}`
    }));

    await run([fakeCollector('auth', listing, { complete: true })]);
    const summary = await run([fakeCollector('auth', listing.slice(0, 3), { complete: true })]);

    assert.equal(summary.expired.removedFromSource, 1);
    const closed = await Job.findOne({ sourceJobId: 'A3' });
    assert.equal(closed.isActive, false);
    assert.equal(closed.closedReason, 'removed_from_source');

    await run([fakeCollector('auth', listing, { complete: true })]);
    assert.equal((await Job.findOne({ sourceJobId: 'A3' })).isActive, true);
});

it('glitch guard: a feed that suddenly drops >50% of jobs closes nothing', async () => {
    const listing = Array.from({ length: 12 }, (_, i) => ({
        title: `SF Dev ${i}`, jobUrl: `https://glitch.com/${i}`, sourceJobId: `G${i}`
    }));

    await run([fakeCollector('glitchy', listing, { complete: true })]);
    const summary = await run([fakeCollector('glitchy', listing.slice(0, 2), { complete: true })]);

    assert.equal(summary.expired.skippedScopes.length, 1);
    assert.equal(await Job.countDocuments({ source: 'glitchy', isActive: true }), 12);
});

it('past application deadline closes the job', async () => {
    const summary = await run([fakeCollector('dl', [{
        title: 'Salesforce Developer DL', jobUrl: 'https://dl.com/1', sourceJobId: 'D1',
        applicationDeadline: '2020-01-01'
    }])]);

    assert.ok(summary.expired.deadlinePassed >= 1);
    assert.equal((await Job.findOne({ sourceJobId: 'D1' })).closedReason, 'deadline_passed');
});

it('jobs unseen for staleDays are closed as stale', async () => {
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await run([fakeCollector('stale-src', [{ title: 'SF Old', jobUrl: 'https://st.com/1', sourceJobId: 'S1' }])], { now: old });

    const summary = await run([fakeCollector('other', [])]);

    assert.ok(summary.expired.stale >= 1);
    assert.equal((await Job.findOne({ sourceJobId: 'S1' })).closedReason, 'stale');
});

it('one failing source does not stop the others (status partial)', async () => {
    const broken = {
        name: 'broken', label: 'Broken', isEnabled: () => ({ enabled: true }),
        fetch: async () => { throw new Error('HTTP 503'); }, normalize: () => null
    };

    const summary = await run([broken, fakeCollector('ok-src', [{ title: 'SF OK', jobUrl: 'https://ok.com/1', sourceJobId: 'OK1' }])]);

    assert.equal(summary.status, 'partial');
    assert.equal(summary.sources[0].error, 'HTTP 503');
    assert.equal(summary.totals.inserted, 1);
});

it('invalid records are counted and do not block valid ones', async () => {
    const summary = await run([fakeCollector('mixed', [
        { title: 'SF Valid', jobUrl: 'https://mx.com/1', sourceJobId: 'M1' },
        { title: 'SF Bad URL', jobUrl: 'not-a-url', sourceJobId: 'M2' }
    ])]);

    assert.equal(summary.sources[0].invalid, 1);
    assert.equal(summary.totals.inserted, 1);
});
