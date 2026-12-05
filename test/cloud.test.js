import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';

/*
 * Cloud hosting: dashboard login, app origin, and private files in the database.
 * Separate test database; no network besides 127.0.0.1.
 */

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/salesforce_career_agent_cloud-test';
const { requireLogin, sessionRouter, createSession, validSession } = await import('../src/middleware/login.js');
const { isAppOrigin } = await import('../src/middleware/localOnly.js');
const { saveToDb, readStored } = await import('../src/services/storage/fileStore.js');
const { createDbTokenStore } = await import('../src/integrations/gmail/tokenStore.js');

before(async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.db.dropDatabase();
});
after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
});

const config = { APP_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(40), NODE_ENV: 'production' };

async function serve(cfg) {
    const app = express();
    app.use(express.json());
    app.use('/api/session', sessionRouter(cfg));
    app.use('/api', requireLogin(cfg));
    app.get('/api/jobs', (req, res) => res.json({ success: true, secret: 'jobs' }));
    app.get('/api/extension/profile', (req, res) => res.json({ success: true }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
}

it('login: API locked without a session; wrong password refused; right password gives an httpOnly secure cookie', async () => {
    const { server, base } = await serve(config);
    try {
        const locked = await fetch(`${base}/api/jobs`);
        assert.equal(locked.status, 401);
        assert.equal((await locked.json()).code, 'login_required');

        assert.deepEqual(await (await fetch(`${base}/api/session/status`)).json(), { success: true, loginRequired: true, loggedIn: false });

        const post = password => fetch(`${base}/api/session/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
        assert.equal((await post('nope')).status, 401);

        const ok = await post(config.APP_PASSWORD);
        assert.equal(ok.status, 200);
        const cookie = ok.headers.get('set-cookie');
        assert.match(cookie, /ca_session=/);
        assert.match(cookie, /HttpOnly/i);
        assert.match(cookie, /Secure/i);
        assert.match(cookie, /SameSite=Lax/i);

        const session = cookie.split(';')[0];
        const open = await fetch(`${base}/api/jobs`, { headers: { cookie: session } });
        assert.equal(open.status, 200);

        const forged = await fetch(`${base}/api/jobs`, { headers: { cookie: `ca_session=${Date.now() + 1e9}.forged` } });
        assert.equal(forged.status, 401, 'a made-up cookie is refused');

        assert.equal((await fetch(`${base}/api/extension/profile`)).status, 200, 'extension routes use their own pairing key');
    } finally {
        server.close();
    }
});

it('login: off when no password is set (the Mac setup)', async () => {
    const { server, base } = await serve({ NODE_ENV: 'development' });
    try {
        assert.equal((await fetch(`${base}/api/jobs`)).status, 200);
    } finally {
        server.close();
    }
});

it('sessions expire and are tied to the secret', () => {
    const token = createSession(1000, config);
    assert.equal(validSession(token, 2000, config), true);
    assert.equal(validSession(token, 1000 + 31 * 86400000, config), false, 'expired after 30 days');
    assert.equal(validSession(token, 2000, { ...config, SESSION_SECRET: 'y'.repeat(40) }), false);
});

it('app origin: only the configured address is trusted', () => {
    assert.equal(isAppOrigin('https://career.onrender.com', 'https://career.onrender.com'), true);
    assert.equal(isAppOrigin('https://evil.example', 'https://career.onrender.com'), false);
    assert.equal(isAppOrigin('https://career.onrender.com', undefined), false);
});

it('database storage: CV bytes and the encrypted Gmail login survive without any files', async () => {
    const pdf = Buffer.from('%PDF-1.4 test');
    const storagePath = await saveToDb('cv-test', pdf, 'application/pdf');
    assert.equal(storagePath, 'db:cv-test');
    assert.deepEqual(await readStored(storagePath), pdf);
    await assert.rejects(readStored('db:missing'), { code: 'ENOENT' });

    const store = createDbTokenStore({ hexKey: 'a'.repeat(64) });
    assert.equal(await store.load(), null);
    await store.save({ refresh_token: 'r1' });
    assert.deepEqual(await store.load(), { refresh_token: 'r1' });
    const raw = await mongoose.connection.db.collection('storedfiles').findOne({ key: 'gmail-token' });
    assert.doesNotMatch(Buffer.from(raw.data.buffer).toString('utf8'), /r1/, 'stored encrypted');
    await store.clear();
    assert.equal(await store.load(), null);
});
