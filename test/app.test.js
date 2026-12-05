import test from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGODB_URI ||= 'mongodb://127.0.0.1:27017/test-not-used';

const { createApp } = await import('../src/app.js');

// Ephemeral port; no database connection is opened in these tests.
const server = createApp().listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => server.close());

test('GET / responds', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).success, true);
});

test('GET /api/health reports database state honestly (503 when disconnected)', async () => {
    const res = await fetch(`${base}/api/health`);
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.equal(body.database, 'disconnected');
    assert.equal(body.outreachMode, 'draft');
});

test('existing POST /api/jobs/score route still works', async () => {
    const res = await fetch(`${base}/api/jobs/score`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'career-agent' },
        body: JSON.stringify({
            title: 'Salesforce Developer',
            location: 'Jaipur',
            description: '2+ years hands-on Salesforce delivery and 7+ years as a Lead Developer overall. Required: Apex, LWC, SOQL.'
        })
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.profileSource, 'baseline', 'no DB in this test -> spec baseline profile');
    assert.equal(body.matching.experience.overallMinYears, 7);
    assert.equal(body.matching.recommendation, 'Not Suitable');
    assert.match(body.matching.hardRuleTriggered, /7\+ years/);
});

test('POST /api/jobs/score validates input', async () => {
    const res = await fetch(`${base}/api/jobs/score`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'career-agent' },
        body: JSON.stringify({ description: 'no title' })
    });
    assert.equal(res.status, 400);
});

test('malformed JSON returns 400, unknown route returns 404', async () => {
    const bad = await fetch(`${base}/api/jobs/score`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'career-agent' },
        body: '{bad'
    });
    assert.equal(bad.status, 400);

    const missing = await fetch(`${base}/nope`);
    assert.equal(missing.status, 404);
});

test('security headers are set', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
});
