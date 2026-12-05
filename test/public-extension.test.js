import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

/*
 * The public "Apply Assistant" extension: its real scripts run inside a
 * simulated page (jsdom). No server, no network.
 */

const read = file => fs.readFileSync(new URL(`../public-extension/${file}`, import.meta.url), 'utf8');
const rules = read('lib/rules.js');
const autofill = read('lib/autofill.js');
const compose = read('lib/compose.js');
const store = read('lib/store.js');

const profile = {
    fullName: 'Asha Verma', email: 'asha@example.net', phone: '+91 98765 43210', city: 'Pune', state: 'Maharashtra', country: 'India',
    pincode: '411001', currentRole: 'Frontend Developer', currentCompany: 'Acme Labs', primaryField: 'React',
    totalExperienceYears: 3.8, relevantExperienceYears: 2.5, qualification: 'B.Tech', noticePeriodDays: 30,
    currentCtcLpa: 7, expectedCtcLpa: 10, skills: ['React', 'TypeScript', 'CSS', 'Node.js'],
    linkedin: 'https://www.linkedin.com/in/asha', github: 'https://github.com/asha', portfolio: '', coverNote: 'Hi, I build web apps.'
};

function page(html) {
    const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { runScripts: 'outside-only', url: 'https://careers.example.org/apply' });
    for (const source of [rules, autofill, compose]) dom.window.eval(source);
    return dom.window;
}

it('autofill fills what the user entered, including links and current company, and never sensitive fields', () => {
    const win = page(`
      <label for="a">Full name</label><input id="a" required>
      <label for="b">Email</label><input id="b" type="email">
      <label for="c">Mobile number</label><input id="c">
      <label for="d">LinkedIn profile URL</label><input id="d">
      <label for="e">GitHub</label><input id="e">
      <label for="f">Current company</label><input id="f">
      <label for="g">Current CTC (in Lakhs)</label><input id="g" type="number" step="0.1">
      <label for="h">How many years of experience do you have with React?</label><input id="h" type="number" step="0.1">
      <label for="i">Total experience (years)</label><input id="i" type="number">
      <label for="j">Gender</label><input id="j" required>
      <label for="k">Date of birth</label><input id="k">
      <label for="l">PAN number</label><input id="l">
      <label for="m">Pincode</label><input id="m">
      <label for="n">How many years of experience with Kubernetes?</label><input id="n" type="number" required>
      <label for="o">Notice period</label><select id="o"><option>Select</option><option>Immediate</option><option>1 Month</option><option>2 Months</option></select>
    `);
    const report = win.CareerAgentAutofill.fill(profile, { doc: win.document });
    const value = id => win.document.getElementById(id).value;

    assert.equal(value('a'), 'Asha Verma');
    assert.equal(value('c'), '9876543210');
    assert.equal(value('d'), 'https://www.linkedin.com/in/asha');
    assert.equal(value('e'), 'https://github.com/asha');
    assert.equal(value('f'), 'Acme Labs');
    assert.equal(value('g'), '7');
    assert.equal(value('h'), '2.5', 'main-field years use relevant experience');
    assert.equal(value('i'), '4', 'integer field rounds honestly');
    assert.equal(value('m'), '411001');
    assert.equal(value('o'), '1 Month');
    for (const id of ['j', 'k', 'l', 'n']) assert.equal(value(id), '', `${id} must stay empty`);
    assert.ok(report.needsYou.some(label => /Gender/.test(label)));
    assert.ok(report.needsYou.some(label => /Kubernetes/.test(label)), 'unknown tool years are never guessed');
});

it('reads a hiring post: role, company, emails (no-reply ignored)', () => {
    const win = page('');
    const parsed = win.ApplyCompose.parsePost(`We're hiring a Senior React Developer at Brightwave Tech!
3+ years experience. Pune / Remote. Share your CV at careers@brightwave.io (no calls). Updates from noreply@linkedin.com`);
    assert.equal(parsed.title, 'Senior React Developer');
    assert.equal(parsed.company, 'Brightwave Tech');
    assert.deepEqual([...parsed.emails], ['careers@brightwave.io']);

    const fromDomain = win.ApplyCompose.parsePost('Looking for a QA Engineer. Send resumes to hr@zentrix.co.in');
    assert.equal(fromDomain.company, 'Zentrix');
});

it('writes an honest email from the profile and the post, with a Gmail compose link', () => {
    const win = page('');
    const { composeEmail, gmailComposeUrl, yearsPhrase } = win.ApplyCompose;
    const draft = composeEmail({ profile, post: { title: 'Senior React Developer', company: 'Brightwave Tech', text: 'React and TypeScript, some GraphQL' }, recruiterName: 'Neha Singh' });

    assert.match(draft.body, /^Hi Neha,/);
    assert.match(draft.body, /Senior React Developer/);
    assert.match(draft.body, /nearly 4 years/);
    assert.match(draft.body, /React and TypeScript/);
    assert.doesNotMatch(draft.body, /GraphQL/, 'never claims a skill the user did not list');
    assert.match(draft.body, /within 30 days/);
    assert.match(draft.subject, /Asha/);

    const url = new URL(gmailComposeUrl({ to: 'careers@brightwave.io', ...draft }));
    assert.equal(url.hostname, 'mail.google.com');
    assert.equal(url.searchParams.get('to'), 'careers@brightwave.io');
    assert.equal(url.searchParams.get('body'), draft.body);

    assert.equal(yearsPhrase(1), '1 year');
    assert.equal(yearsPhrase(2.2), 'over 2 years');
    assert.equal(yearsPhrase(2.5), 'about 2 and a half years');
    assert.equal(yearsPhrase(1.5), 'about a year and a half');
    assert.equal(yearsPhrase(0), '');
});

it('a profile with no experience or skills still gives a sensible email', () => {
    const win = page('');
    const draft = win.ApplyCompose.composeEmail({ profile: { fullName: 'Ravi K', email: 'r@x.org' }, post: { title: '', company: '', text: '' } });
    assert.match(draft.body, /I'm a professional\./);
    assert.doesNotMatch(draft.body, /undefined|null|NaN/);
    assert.match(draft.subject, /Job application/);
});

it('CSV export neutralises spreadsheet formulas', () => {
    const win = new JSDOM('', { runScripts: 'outside-only' }).window;
    win.chrome = { storage: { local: {} } };
    win.eval(store);
    const csv = win.ApplyStore.csv([['Role', 'Company'], ['=HYPERLINK("x")', 'A, "B"']]);
    assert.equal(csv, 'Role,Company\n"\'=HYPERLINK(""x"")","A, ""B"""');
});

it('manifest asks for the minimum: no host permissions, no network', () => {
    const manifest = JSON.parse(read('manifest.json'));
    assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'scripting', 'storage']);
    assert.equal(manifest.host_permissions, undefined);
    assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
    for (const file of [...Object.values(manifest.icons), manifest.action.default_popup, manifest.options_ui.page]) {
        assert.ok(fs.existsSync(new URL(`../public-extension/${file}`, import.meta.url)), `${file} exists`);
    }
    const scripts = ['popup.js', 'options.js', 'lib/store.js', 'lib/compose.js', 'lib/rules.js', 'lib/autofill.js'].map(read).join('\n');
    assert.doesNotMatch(scripts, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket/, 'no network calls anywhere');
});
