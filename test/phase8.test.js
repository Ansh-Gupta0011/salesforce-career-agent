import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

/*
 * Phase 8: settings, runner, scheduler, rate limit, single-process dashboard.
 * SEPARATE test database; agents are replaced with fakes (no network, no Gmail).
 */

const TEST_URI = (process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test')
    .replace(/-test$/, '-phase8-test');
process.env.MONGODB_URI ||= TEST_URI;
process.env.LLM_PROVIDER = 'none';

const { getSettings, updateSettings, envFor, defaultsFrom } = await import('../src/services/settings.js');
const { runAgentTask, runPipeline, runWatch } = await import('../src/services/scheduler/runner.js');
const { startScheduler, stopScheduler, scheduleStatus, catchUp } = await import('../src/services/scheduler/scheduler.js');
const { rateLimit } = await import('../src/middleware/rateLimit.js');
const { createApp } = await import('../src/app.js');
const { AgentExecution, Settings } = await import('../src/models/index.js').then(async models => ({ ...models, Settings: (await import('../src/models/Settings.js')).default }));

let available = true;
try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) throw new Error('Refusing non-test database');
    await mongoose.connection.dropDatabase();
    await Settings.syncIndexes();
} catch (error) {
    if (/Refusing/.test(error.message)) throw error;
    available = false;
}

test.after(async () => {
    await stopScheduler();
    if (available) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);

// ---------- settings ----------

it('settings: .env defaults until saved; saved values override; envFor maps them for agents', async () => {
    const defaults = await getSettings();
    assert.equal(defaults.outreach.mode, 'draft');
    assert.deepEqual(defaults.search.locations, defaultsFrom().search.locations);

    const saved = await updateSettings({
        outreach: { mode: 'auto', dailyCap: 5, recommendations: ['Strong Match'] },
        search: { keywords: ['salesforce developer'], locations: ['Jaipur', 'Remote'] },
        llm: { maxCallsPerRun: 10 }
    });
    assert.equal(saved.outreach.mode, 'auto');
    assert.equal(saved.outreach.minScore, defaults.outreach.minScore, 'untouched fields keep defaults');

    const env = envFor(saved);
    assert.equal(env.OUTREACH_MODE, 'auto');
    assert.equal(env.OUTREACH_DAILY_CAP, 5);
    assert.equal(env.OUTREACH_RECOMMENDATIONS, 'Strong Match');
    assert.equal(env.LLM_MAX_CALLS_PER_RUN, 10);
    assert.ok(env.MONGODB_URI, 'other env values preserved');
});

it('settings: invalid values are rejected and nothing is saved', async () => {
    const before = await getSettings();
    for (const patch of [
        { scheduler: { discovery: 'every morning' } },
        { outreach: { dailyCap: 500 } },
        { outreach: { sendWindow: '25:00-13:00' } },
        { outreach: { recommendations: ['Not Suitable'] } },
        { search: { keywords: [] } },
        { secrets: { LLM_API_KEY: 'x' } }
    ]) {
        await assert.rejects(updateSettings(patch), error => error.status === 400, JSON.stringify(patch));
    }
    assert.deepEqual(await getSettings(), before);
});

// ---------- runner ----------

it('runner: success, one-at-a-time lock, blocked and crashed runs are recorded', async () => {
    let release;
    const slow = { discovery: () => new Promise(resolve => { release = () => resolve({ status: 'success', totals: { inserted: 3 } }); }) };

    const first = runAgentTask('discovery', { runners: slow });
    const second = await runAgentTask('discovery', { runners: slow });
    assert.equal(second.status, 'skipped', 'second concurrent run is refused');
    // The runner loads settings before calling the agent; wait until the fake agent has started.
    while (!release) await new Promise(resolve => setTimeout(resolve, 5));
    release();
    assert.equal((await first).status, 'success');

    const blocked = await runAgentTask('outreach', { runners: { outreach: async () => ({ status: 'blocked', problems: ['Connect Gmail'] }) } });
    assert.equal(blocked.status, 'blocked');
    const blockedRecord = await AgentExecution.findOne({ agent: 'outreach' }).sort({ startedAt: -1 });
    assert.equal(blockedRecord.status, 'failed');
    assert.match(blockedRecord.failures[0].message, /Blocked: Connect Gmail/);

    const crashed = await runAgentTask('replies', { runners: { replies: async () => { throw new Error('boom'); } } });
    assert.equal(crashed.status, 'failed');
    assert.equal((await AgentExecution.findOne({ agent: 'reply_sync' })).failures[0].message, 'boom');

    await assert.rejects(runAgentTask('delete-everything'), /Unknown agent/);
});

it('runner: agents receive the saved settings', async () => {
    let seen;
    await runAgentTask('discovery', { runners: { discovery: async ({ env, settings }) => { seen = { env, settings }; return { status: 'success' }; } } });
    assert.equal(seen.env.OUTREACH_MODE, 'auto');
    assert.deepEqual([...seen.settings.search.locations], ['Jaipur', 'Remote']);
});

it('pipeline runs discovery before analysis', async () => {
    const order = [];
    const runners = {
        discovery: async () => { order.push('discovery'); return { status: 'success' }; },
        analysis: async () => { order.push('analysis'); return { status: 'success' }; }
    };
    const result = await runPipeline({ runners });
    assert.deepEqual(order, ['discovery', 'analysis']);
    assert.equal(result.analysis.status, 'success');
});

// ---------- scheduler ----------

it('scheduler: off by default; on registers all agents + catch-up with next run times (India time)', async () => {
    assert.deepEqual(await startScheduler({ settings: await getSettings() }), []);
    assert.equal(scheduleStatus().enabled, false);

    const settings = await updateSettings({ scheduler: { enabled: true, outreach: '30 10 * * 1-5' } });
    const status = await startScheduler({ settings, run: async () => ({}) });
    assert.equal(status.enabled, true);
    assert.deepEqual(status.jobs.map(job => job.agent), ['discovery', 'analysis', 'outreach', 'replies', 'watch', 'catch-up']);
    assert.equal(status.jobs.find(job => job.agent === 'watch').expression, '5 * * * *', 'hourly watch');

    const outreach = status.jobs.find(job => job.agent === 'outreach');
    const next = outreach.nextRun;
    const ist = new Date(next.getTime() + 5.5 * 3600000);
    assert.equal(`${ist.getUTCHours()}:${ist.getUTCMinutes()}`, '10:30');
    assert.ok([1, 2, 3, 4, 5].includes(ist.getUTCDay()), 'weekday only');

    await stopScheduler();
    assert.equal(scheduleStatus().jobs.length, 0);
});

it('catch-up: runs only agents without a success in the last 24h', async () => {
    const saturday = new Date('2026-12-05T06:00:00Z'); // 11:30 IST, a Saturday: no outreach catch-up
    await AgentExecution.deleteMany({});
    await AgentExecution.create({ agent: 'discovery', status: 'success', startedAt: new Date(saturday - 2 * 3600000) });
    await AgentExecution.create({ agent: 'analyzer', status: 'success', startedAt: new Date(saturday - 30 * 3600000) });

    const ran = [];
    await catchUp({ now: saturday, run: async agent => { ran.push(agent); return {}; } });
    assert.deepEqual(ran, ['analysis', 'replies']);
});

it('catch-up: missed weekday outreach runs once the window opens, once per day', async () => {
    await AgentExecution.deleteMany({ agent: 'outreach' });
    const draft = { mode: 'draft', sendWindow: '10:00-13:00' };
    const at = iso => new Date(iso);
    const { outreachDue } = await import('../src/services/scheduler/scheduler.js');

    assert.equal(await outreachDue({ now: at('2026-12-07T03:00:00Z'), outreach: draft }), false, 'Mon 08:30 IST: window not open yet');
    assert.equal(await outreachDue({ now: at('2026-12-07T10:00:00Z'), outreach: draft }), true, 'Mon 15:30 IST, draft mode: catch up');
    assert.equal(await outreachDue({ now: at('2026-12-07T10:00:00Z'), outreach: { ...draft, mode: 'auto' } }), false, 'auto mode waits for the window');
    assert.equal(await outreachDue({ now: at('2026-12-07T06:00:00Z'), outreach: { ...draft, mode: 'auto' } }), true, 'auto mode inside the window');
    assert.equal(await outreachDue({ now: at('2026-12-06T06:00:00Z'), outreach: draft }), false, 'Sunday: no outreach');

    await AgentExecution.create({ agent: 'outreach', trigger: 'api', status: 'success', startedAt: at('2026-12-07T04:00:00Z') });
    assert.equal(await outreachDue({ now: at('2026-12-07T10:00:00Z'), outreach: draft }), true, 'a single post draft does not count');

    await AgentExecution.create({ agent: 'outreach', trigger: 'cron', status: 'success', startedAt: at('2026-12-07T05:00:00Z') });
    assert.equal(await outreachDue({ now: at('2026-12-07T10:00:00Z'), outreach: draft }), false, 'already ran today');
    assert.equal(await outreachDue({ now: at('2026-12-08T05:00:00Z'), outreach: draft }), true, 'next day runs again');
});

// ---------- HTTP: settings API, rate limit, dashboard serving ----------

async function serve(app) {
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
}

it('settings API: read, update (reloads scheduler), validation error, health reflects settings', async () => {
    const { server, base } = await serve(createApp());
    const headers = { 'content-type': 'application/json', 'x-requested-with': 'career-agent' };
    try {
        const read = await (await fetch(`${base}/api/settings`)).json();
        assert.equal(read.settings.outreach.mode, 'auto');
        assert.equal(JSON.stringify(read).includes(process.env.MONGODB_URI), false, 'no connection strings or secrets');

        const put = await fetch(`${base}/api/settings`, { method: 'PUT', headers, body: JSON.stringify({ outreach: { mode: 'draft' }, scheduler: { enabled: false } }) });
        assert.equal(put.status, 200);
        const health = await (await fetch(`${base}/api/health`)).json();
        assert.equal(health.outreachMode, 'draft');
        assert.equal(health.schedulerEnabled, false);

        const bad = await fetch(`${base}/api/settings`, { method: 'PUT', headers, body: JSON.stringify({ scheduler: { analysis: 'tomorrow' } }) });
        assert.equal(bad.status, 400);

        const noHeader = await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' });
        assert.equal(noHeader.status, 403);

        const runs = await (await fetch(`${base}/api/settings/runs`)).json();
        assert.ok(runs.runs.length >= 1);
        assert.equal(runs.runs.some(run => run.failures.some(failure => 'stack' in failure)), false, 'stack traces not exposed');
    } finally {
        server.close();
    }
});

it('rate limiter returns 429 with Retry-After after the limit', async () => {
    const express = (await import('express')).default;
    const app = express();
    app.use(rateLimit({ windowMs: 60000, max: 3 }));
    app.get('/x', (req, res) => res.json({ ok: true }));
    const { server, base } = await serve(app);
    try {
        const codes = [];
        for (let i = 0; i < 5; i++) codes.push((await fetch(`${base}/x`)).status);
        assert.deepEqual(codes, [200, 200, 200, 429, 429]);
        assert.ok(Number((await fetch(`${base}/x`)).headers.get('retry-after')) > 0);
    } finally {
        server.close();
    }
});

it('npm run app mode serves the dashboard and keeps the API working', async () => {
    const { server, base } = await serve(createApp({ serveClient: true }));
    try {
        const home = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
        assert.equal(home.status, 200);
        assert.match(await home.text(), /<div id="root">/);

        const deepLink = await fetch(`${base}/applications?status=Applied`, { headers: { accept: 'text/html' } });
        assert.match(await deepLink.text(), /<div id="root">/, 'client-side routes get index.html');

        assert.equal((await fetch(`${base}/api/health`)).headers.get('content-type').includes('json'), true);
        assert.equal((await fetch(`${base}/api/nope`)).status, 404, 'unknown API routes are still 404 JSON');
    } finally {
        server.close();
    }
});

// ---------- hourly watch + notifications ----------

it('watch: find -> score -> outreach forced to DRAFT -> notify; off switch respected', async () => {
    await Settings.deleteMany({});
    await updateSettings({ outreach: { mode: 'auto' } });
    const order = [];
    const runners = {
        discovery: async () => { order.push('discovery'); return { status: 'success' }; },
        analysis: async () => { order.push('analysis'); return { status: 'success' }; },
        outreach: async ({ env }) => { order.push(`outreach:${env.OUTREACH_MODE}`); return { status: 'success' }; }
    };
    let told = null;
    const result = await runWatch({ runners, notify: async args => { told = args; return { drafts: 1, matches: 0 }; } });
    assert.equal(result.status, 'success');
    assert.deepEqual(order, ['discovery', 'analysis', 'outreach:draft'], 'never auto-sends from the hourly watch');
    assert.equal(told.watch.notifyEmail, true);

    await updateSettings({ watch: { enabled: false } });
    order.length = 0;
    assert.equal((await runWatch({ runners, notify: async () => ({}) })).status, 'skipped');
    assert.deepEqual(order, []);
    await Settings.deleteMany({});
});
