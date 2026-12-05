import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

/*
 * Hourly-watch notifications: who gets told what, exactly once, on a separate
 * test database with a fake Gmail and a fake Mac notifier.
 */

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/salesforce_career_agent_notify-test';
const { Job, Outreach } = await import('../src/models/index.js');
const { notifyNews, composeNotice, macNotification } = await import('../src/services/notify/notifier.js');

before(async () => {
    await mongoose.connect(process.env.MONGODB_URI);
    await mongoose.connection.db.dropDatabase();
});
after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
});

const job = (over = {}) => Job.create({
    title: 'Salesforce Developer', company: 'Acme', location: 'Jaipur', jobUrl: `https://example.com/jobs/${Math.random()}`,
    source: 'Job post', recommendation: 'Strong Match', matchScore: 82, ...over
});

function fakeGmail() {
    const sent = [];
    return { sent, async getProfileEmail() { return 'me@example.com'; }, async sendMessage(raw) {
        const message = Buffer.from(raw, 'base64url').toString('utf8');
        const [head, body] = message.split('\r\n\r\n');
        sent.push(`${head}\n${Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8')}`);
        return {};
    } };
}

it('tells the user once about new drafts and matches, by Mac notification and an email to themselves', async () => {
    const drafted = await job({ company: 'Acme' });
    await Outreach.create({ job: drafted._id, companyName: 'Acme', hrContact: new mongoose.Types.ObjectId(), type: 'initial', mode: 'draft', status: 'drafted', toEmail: 'hr@acme.com', subject: 's', bodyText: 'b', gmail: { messageId: 'abc123' } });
    await job({ company: 'Beta', matchScore: 74, recommendation: 'Possible Match' });
    await job({ company: 'Old', firstSeenAt: new Date(Date.now() - 10 * 86400000) });
    await job({ company: 'Weak', recommendation: 'Not Suitable' });

    const gmail = fakeGmail();
    const pops = [];
    const result = await notifyNews({ gmail, watch: { notifyDesktop: true, notifyEmail: true }, desktop: async (title, text) => { pops.push(text); return true; } });

    assert.deepEqual({ drafts: result.drafts, matches: result.matches, desktop: result.desktop, email: result.email }, { drafts: 1, matches: 1, desktop: true, email: true });
    assert.match(pops[0], /1 email to HR ready in Gmail Drafts: Acme/);
    assert.equal(gmail.sent.length, 1);
    assert.match(gmail.sent[0], /^To: me@example\.com/m, 'only ever to the user themselves');
    assert.match(gmail.sent[0], /#drafts\?compose=abc123/);
    assert.match(gmail.sent[0], /Beta/);
    assert.doesNotMatch(gmail.sent[0], /Old|Weak/);

    const again = await notifyNews({ gmail, watch: { notifyDesktop: true, notifyEmail: true }, desktop: async () => true });
    assert.equal(again.drafts + again.matches, 0, 'nothing is announced twice');
    assert.equal(gmail.sent.length, 1);
});

it('keeps items unannounced if every channel failed, so they are retried next hour', async () => {
    await job({ company: 'Gamma' });
    const failed = await notifyNews({ gmail: null, watch: { notifyDesktop: true, notifyEmail: true }, desktop: async () => false });
    assert.equal(failed.matches, 1);
    const retry = await notifyNews({ gmail: fakeGmail(), watch: { notifyDesktop: false, notifyEmail: true } });
    assert.equal(retry.matches, 1);
    assert.equal(retry.email, true);
});

it('notice text and safe Mac notification quoting', async () => {
    const notice = composeNotice({ drafts: [], matches: [{ title: 'Dev', company: 'X', recommendation: 'Strong Match', matchScore: 80, jobUrl: 'https://x' }] });
    assert.equal(notice.subject, '1 new Salesforce job match');
    let script;
    await macNotification('T', 'say "hi" \\ now\nplease', (cmd, args, opts, done) => { script = args[1]; done(null); });
    if (process.platform === 'darwin') assert.equal(script, 'display notification "say \\"hi\\" \\\\ now please" with title "T" sound name "Glass"');
});
