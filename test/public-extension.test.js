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
    assert.deepEqual(manifest.optional_host_permissions, ['https://*.linkedin.com/*', 'https://lnkd.in/*', 'https://mail.google.com/*'], 'LinkedIn and Gmail, each asked only when used');
    assert.equal(manifest.background.service_worker, 'background.js');
    assert.equal(manifest.content_security_policy.extension_pages, "script-src 'self'; object-src 'none'; connect-src https://*.linkedin.com https://lnkd.in", 'the only network access is LinkedIn');
    for (const file of [...Object.values(manifest.icons), manifest.action.default_popup, manifest.options_ui.page]) {
        assert.ok(fs.existsSync(new URL(`../public-extension/${file}`, import.meta.url)), `${file} exists`);
    }
    const scripts = ['options.js', 'background.js', 'lib/store.js', 'lib/compose.js', 'lib/rules.js', 'lib/autofill.js', 'lib/linkedin.js', 'lib/gmailAttach.js'].map(read).join('\n');
    assert.doesNotMatch(scripts, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket/, 'no network calls outside the popup');
    const popupCode = read('popup.js');
    assert.equal(popupCode.match(/\bfetch\(/g).length, 1, 'one fetch: the pasted LinkedIn link');
    assert.match(popupCode, /credentials: 'omit'/, 'sends no cookies');
    assert.doesNotMatch(popupCode, /XMLHttpRequest|sendBeacon|WebSocket/);
});

function storeWindow() {
    const win = new JSDOM('', { runScripts: 'outside-only' }).window;
    const data = {};
    win.chrome = { storage: { local: {
        get: async key => ({ [key]: data[key] }),
        set: async values => Object.assign(data, values),
        remove: async key => { delete data[key]; },
        clear: async () => { for (const key of Object.keys(data)) delete data[key]; }
    } } };
    win.eval(store);
    return { win, data };
}

it('the sample CSV imports cleanly (it is the documented format)', () => {
    const { win } = storeWindow();
    const { entries, errors } = win.ApplyStore.applicationsFromCsv(win.ApplyStore.SAMPLE_CSV);
    assert.equal(errors.length, 0);
    assert.equal(entries.length, 3);
    assert.equal(entries[2].title, 'Salesforce Consultant (LWC, Flows)', 'quoted comma kept');
    assert.equal(entries[1].status, 'Interview');
    assert.equal(entries[0].date.slice(0, 10), '2026-11-28');
    assert.equal(entries[2].url, '');
});

it('CSV import: other header names, DD/MM/YYYY, our own export, and clear row errors', () => {
    const { win } = storeWindow();
    const { applicationsFromCsv, csv } = win.ApplyStore;
    const text = '﻿Job Title;x\r\n'.replace(';x', ',Company Name,Stage,URL,Applied On') + '\r\n'
        + 'Apex Dev,Acme,interview,https://a.example/1,05/11/2026\r\n'
        + ',NoRole,Applied,,\r\n'
        + 'QA,Beta,Hired,,\r\n'
        + 'Ops,Gamma,,javascript:alert(1),31/02/2026\r\n'
        + 'Ops,Gamma,,javascript:alert(1),\r\n';
    const { entries, errors } = applicationsFromCsv(text);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].status, 'Interview');
    assert.equal(entries[0].date.slice(0, 10), '2026-11-05', 'Indian day/month order');
    assert.equal(entries[1].url, '', 'only http(s) links are kept');
    assert.equal(errors.length, 3);
    assert.match(errors.join('\n'), /Row 3: Role and Company/);
    assert.match(errors.join('\n'), /Row 4: status "Hired"/);
    assert.match(errors.join('\n'), /Row 5: date "31\/02\/2026"/);

    // What "Export CSV" writes comes back in unchanged (formula guard removed).
    const exported = csv([win.ApplyStore.CSV_COLUMNS, ['2026-10-01', '=SUM(A1)', 'Co, Ltd', 'LinkedIn', '', 'Offer', '']]);
    const back = applicationsFromCsv(exported).entries[0];
    assert.equal(back.title, '=SUM(A1)');
    assert.equal(back.company, 'Co, Ltd');

    assert.match(applicationsFromCsv('Name,Phone\nA,1').errors[0], /at least Role and Company/);
});

it('importing the same CSV twice adds nothing the second time', async () => {
    const { win, data } = storeWindow();
    const { entries } = win.ApplyStore.applicationsFromCsv(win.ApplyStore.SAMPLE_CSV);
    assert.deepEqual({ ...(await win.ApplyStore.importApplications(entries)) }, { added: 3, skipped: 0 });
    assert.deepEqual({ ...(await win.ApplyStore.importApplications(entries)) }, { added: 0, skipped: 3 });
    assert.equal(data.applications.length, 3);
    assert.equal(data.applications[0].date.slice(0, 10), '2026-11-28', 'newest first');
});

it('agent profile → Apply Assistant file uses only known facts', async () => {
    const { toApplyAssistantBackup } = await import('../src/scripts/extensionProfile.js');
    const backup = toApplyAssistantBackup({
        candidate: { fullName: 'Ravi K', email: 'r@x.org', phone: '999', currentRole: 'Salesforce Developer', totalExperienceYears: 1.8, salesforceExperienceYears: 1.8, qualification: 'MCA', noticePeriodDays: 30, expectedCtc: { minLpa: 6, maxLpa: 7, currency: 'INR' }, preferredLocations: ['Remote India', 'Jaipur'] },
        skills: [{ name: 'Apex' }, { name: 'SOQL' }, { name: 'Apex' }],
        cv: { name: 'cv.pdf', type: 'application/pdf', size: 3, base64: 'YWJj', savedAt: '2026-12-06T00:00:00.000Z' }
    });
    assert.equal(backup.app, 'apply-assistant');
    assert.equal(backup.applications, undefined, 'restoring never wipes the application list');
    assert.equal(backup.profile.city, 'Jaipur');
    assert.equal(backup.profile.country, 'India');
    assert.equal(backup.profile.primaryField, 'Salesforce');
    assert.equal(backup.profile.expectedCtcLpa, 7);
    assert.deepEqual(backup.profile.skills, ['Apex', 'SOQL']);
    for (const unknown of ['linkedin', 'currentCompany', 'pincode', 'state', 'coverNote']) assert.equal(backup.profile[unknown], '', `${unknown} left blank`);
    assert.equal(backup.profile.currentCtcLpa, null);
    assert.equal(backup.cv.name, 'cv.pdf');
});

function popupWindow({ granted = true, grant = true, loginWall = false, fetchHtml = null, cv = null } = {}) {
    const html = read('popup.html').replace(/<script[^>]*><\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://test/popup.html' });
    const win = dom.window;
    const calls = { created: [], removed: [], requested: 0, messages: [] };
    const local = { profile, ...(cv ? { cv } : {}) };
    const session = {};
    const postUrl = 'https://www.linkedin.com/posts/priya_hiring-activity-1';
    win.chrome = {
        storage: {
            local: { get: async key => ({ [key]: local[key] }), set: async values => Object.assign(local, values), remove: async () => {}, clear: async () => {} },
            session: { get: async key => ({ [key]: session[key] }), set: async values => Object.assign(session, values), remove: async key => { delete session[key]; } }
        },
        runtime: { getURL: path => `chrome-extension://test/${path}`, sendMessage: message => { calls.messages.push(message); } },
        tabs: {
            query: async () => [{ id: 1, url: 'https://example.org/' }],
            create: async options => { calls.created.push(options); return { id: 9 }; },
            get: async () => ({ id: 9, status: 'complete', url: loginWall ? 'https://www.linkedin.com/authwall?x=1' : postUrl }),
            remove: async id => { calls.removed.push(id); }
        },
        scripting: {
            executeScript: async ({ files }) => (files ? [] : [{ result: { from: 'post', url: postUrl, text: "We're hiring a Salesforce Developer at Nimbus Cloud! 2+ years with Apex and LWC. Send your CV to priya@nimbuscloud.io" } }])
        },
        permissions: {
            contains: async () => granted,
            request: async () => { calls.requested += 1; granted = grant; return grant; }
        }
    };
    win.close = () => {};
    calls.fetched = [];
    if (fetchHtml) {
        win.fetch = async (url, options) => {
            calls.fetched.push({ url, credentials: options.credentials });
            const html = typeof fetchHtml === 'function' ? fetchHtml(url) : fetchHtml;
            // lnkd.in short links redirect to the post on linkedin.com.
            return { ok: true, url: url.startsWith('https://lnkd.in/') ? postUrl : url, text: async () => html };
        };
    }
    for (const source of [store, compose, read('lib/linkedin.js'), read('popup.js')]) win.eval(source);
    return { win, calls, postUrl, session, local };
}

const until = async (check, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('timed out');
};

it('paste a LinkedIn post link: reads it in a background tab, closes it, fills the HR email', async () => {
    const { win, calls, postUrl } = popupWindow({ granted: false });
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = postUrl;
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden);
    assert.equal(calls.requested, 1, 'LinkedIn access asked on the click');
    assert.deepEqual({ ...calls.created[0] }, { url: postUrl, active: false }, 'opened in the background');
    assert.deepEqual([...calls.removed], [9], 'background tab closed');
    assert.equal($('post-email').value, 'priya@nimbuscloud.io');
    assert.match($('post-title').value, /Salesforce Developer/);
    assert.equal($('post-company').value, 'Nimbus Cloud');
    assert.match($('post-body').value, /Asha Verma/);
    assert.match($('post-meta').textContent, /link you pasted/);
});

it('pasted link: LinkedIn login wall and refused access give clear messages; non-LinkedIn links are not opened', async () => {
    let popup = popupWindow({ loginWall: true });
    let $ = id => popup.win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = popup.postUrl;
    $('paste-form').dispatchEvent(new popup.win.Event('submit', { cancelable: true }));
    await until(() => /log in/i.test($('result').textContent));
    assert.deepEqual([...popup.calls.removed], [9]);

    popup = popupWindow({ granted: false, grant: false });
    $ = id => popup.win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = popup.postUrl;
    $('paste-form').dispatchEvent(new popup.win.Event('submit', { cancelable: true }));
    await until(() => /needs access to linkedin\.com/.test($('result').textContent));
    assert.equal(popup.calls.created.length, 0);

    $('paste-url').value = 'https://evil.example/post';
    $('paste-form').dispatchEvent(new popup.win.Event('submit', { cancelable: true }));
    await until(() => /isn't a LinkedIn link/.test($('result').textContent));
    assert.equal(popup.calls.created.length, 0);
});

it('pasted post text (no link) fills the email without opening anything', async () => {
    const { win, calls } = popupWindow();
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = 'Hiring React Developer at Orbit Labs. Mail resume to jobs@orbitlabs.dev';
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden);
    assert.equal($('post-email').value, 'jobs@orbitlabs.dev');
    assert.equal(calls.created.length, 0);
    assert.equal(calls.requested, 0);
});

it('accepts every kind of LinkedIn link people copy (app short links, country sites, share text)', async () => {
    const cases = [
        ['https://lnkd.in/gAbC123', 'https://lnkd.in/gAbC123'],
        ['https://in.linkedin.com/posts/priya_hiring-activity-1', 'https://in.linkedin.com/posts/priya_hiring-activity-1'],
        ['http://linkedin.com/feed/update/urn:li:activity:7123', 'https://linkedin.com/feed/update/urn:li:activity:7123'],
        ['www.linkedin.com/posts/x-activity-2?utm_source=share', 'https://www.linkedin.com/posts/x-activity-2?utm_source=share'],
        ['Check out this post on LinkedIn: https://lnkd.in/dXyZ9 ', 'https://lnkd.in/dXyZ9'],
        ['  https://m.linkedin.com/posts/abc  ', 'https://m.linkedin.com/posts/abc']
    ];
    for (const [pasted, opened] of cases) {
        const { win, calls } = popupWindow();
        const $ = id => win.document.getElementById(id);
        await until(() => !$('main').hidden);
        $('paste-url').value = pasted;
        $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
        await until(() => calls.created.length > 0 || /isn't/.test($('result').textContent));
        assert.equal(calls.created[0]?.url, opened, pasted);
    }
    // Look-alike domains are not LinkedIn.
    const { win, calls } = popupWindow();
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = 'https://linkedin.com.evil.example/posts/1';
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    await until(() => /isn't a LinkedIn link/.test($('result').textContent));
    assert.equal(calls.created.length, 0);
});

const GUEST_POST = `<!doctype html><html><head>
<meta property="og:description" content="We're hiring! Salesforce Developer at Nimbus Cloud…">
<script type="application/ld+json">{"@context":"http://schema.org","@type":"SocialMediaPosting","author":{"@type":"Person","name":"Priya S"},
"articleBody":"We're hiring a Salesforce Developer at Nimbus Cloud!\\n2+ years with Apex and LWC.\\nSend your CV to priya@nimbuscloud.io"}</script>
<script>document.title = 'should never run'</script></head>
<body><main><article data-test-id="main-feed-activity-card"><p class="attributed-text-segment-list__content">Body copy</p></article></main></body></html>`;

it('reads a post from its page HTML: structured data, then post body, then a description with an email', () => {
    const win = new JSDOM('', { runScripts: 'outside-only' }).window;
    win.eval(read('lib/linkedin.js'));
    const { postFromHtml } = win.ApplyLinkedIn;

    const fromLd = postFromHtml(GUEST_POST);
    assert.equal(fromLd.source, 'json-ld');
    assert.match(fromLd.text, /priya@nimbuscloud\.io/);

    const bodyOnly = postFromHtml(`<html><body><main><article data-test-id="main-feed-activity-card">
        <p class="attributed-text-segment-list__content">Hiring Apex Developer at Orbit Labs<br>3 yrs exp<br>Mail: jobs@orbitlabs.dev</p>
        </article><p class="attributed-text-segment-list__content">Another person's post, more posts section</p></main></body></html>`);
    assert.equal(bodyOnly.source, 'body');
    assert.match(bodyOnly.text, /Orbit Labs\n3 yrs exp\nMail: jobs@orbitlabs\.dev/);
    assert.doesNotMatch(bodyOnly.text, /Another person/);

    const metaOnly = postFromHtml('<html><head><meta property="og:description" content="Hiring LWC dev, share CV at hr@acme.io quickly please"></head><body></body></html>');
    assert.equal(metaOnly.source, 'meta');

    assert.equal(postFromHtml('<html><head><meta name="description" content="Log in or sign up to view. 1 billion members manage their professional identity."></head><body><form action="/uas/login-submit"></form></body></html>'), null, 'login page is not a post');
    assert.equal(postFromHtml(''), null);
});

it('pasted link: fast path reads the HTML without opening any tab or sending cookies', async () => {
    const { win, calls } = popupWindow({ fetchHtml: GUEST_POST });
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = 'https://lnkd.in/gAbC123';
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden, 3000);
    assert.equal(calls.created.length, 0, 'no tab opened');
    assert.deepEqual({ ...calls.fetched[0] }, { url: 'https://lnkd.in/gAbC123', credentials: 'omit' });
    assert.equal($('post-email').value, 'priya@nimbuscloud.io');
    assert.equal(win.document.title, 'Apply Assistant', "the post page's scripts never ran");
});

it('pasted link: when the HTML has no post (login needed) it falls back to the hidden tab', async () => {
    const { win, calls, postUrl } = popupWindow({ fetchHtml: '<html><body><form action="/checkpoint/lg"></form></body></html>' });
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = postUrl;
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden);
    assert.equal(calls.fetched.length, 1);
    assert.equal(calls.created.length, 1, 'tab used as the fallback');
    assert.deepEqual([...calls.removed], [9]);
    assert.equal($('post-email').value, 'priya@nimbuscloud.io');
});

// ---------- CV attached in Gmail ----------

const CV = { base64: Buffer.from('%PDF-1.4 test').toString('base64'), fileName: 'Asha-Verma-CV.pdf', mimeType: 'application/pdf' };

function gmailPage(inner) {
    const win = new JSDOM(`<!doctype html><html><body>${inner}</body></html>`, { runScripts: 'outside-only', url: 'https://mail.google.com/mail/?view=cm' }).window;
    // jsdom has no DataTransfer: a minimal stand-in with the same shape.
    win.eval(`globalThis.DataTransfer = class { constructor() { this.list = []; this.items = { add: f => this.list.push(f) }; } get files() { return this.list; } get types() { return ['Files']; } }`);
    win.eval(read('lib/gmailAttach.js'));
    return win;
}

it('Gmail: CV goes into Gmail\'s attach input and the chip is confirmed', async () => {
    const win = gmailPage('<div aria-label="Message Body" contenteditable="true"></div><input type="file" name="Filedata" multiple><div id="chips"></div>');
    const input = win.document.querySelector('input[name="Filedata"]');
    let files = null;
    Object.defineProperty(input, 'files', { get: () => files, set: value => { files = value; } });
    input.addEventListener('change', () => { win.document.getElementById('chips').innerHTML = `<span>${files[0].name}</span><span>(1K)</span>`; });
    const result = await win.ApplyGmailAttach.attach(CV, { poll: 20 });
    assert.equal(result.attached, true);
    assert.equal(result.method, 'input');
    assert.equal(files[0].type, 'application/pdf');
    assert.match(win.document.getElementById('apply-assistant-note').textContent, /attached Asha-Verma-CV\.pdf/);
});

it('Gmail: without an attach input the CV is dropped onto the email', async () => {
    const win = gmailPage('<div aria-label="Message Body" contenteditable="true"></div><div id="chips"></div>');
    const seen = [];
    win.document.querySelector('[aria-label="Message Body"]').addEventListener('drop', event => {
        seen.push(event.type);
        win.document.getElementById('chips').innerHTML = `<span>${event.dataTransfer.files[0].name}</span>`;
    });
    const result = await win.ApplyGmailAttach.attach(CV, { poll: 20 });
    assert.deepEqual(seen, ['drop']);
    assert.deepEqual({ attached: result.attached, method: result.method }, { attached: true, method: 'drop' });
});

it('Gmail: if nothing works it says so in Gmail and asks for the paperclip', async () => {
    const notOpen = gmailPage('<p>Sign in</p>');
    const first = await notOpen.ApplyGmailAttach.attach(CV, { timeoutMs: 100, poll: 20 });
    assert.equal(first.attached, false);
    assert.match(notOpen.document.getElementById('apply-assistant-note').textContent, /logged in to Gmail.*paperclip/s);

    const ignored = gmailPage('<div aria-label="Message Body" contenteditable="true"></div>');
    const second = await ignored.ApplyGmailAttach.attach(CV, { confirmMs: 100, poll: 20 });
    assert.deepEqual({ attached: second.attached, method: second.method }, { attached: false, method: 'drop' });
    assert.match(ignored.document.getElementById('apply-assistant-note').textContent, /didn't attach|couldn't attach/);
});

function backgroundWorker({ granted = true } = {}) {
    const ctx = new JSDOM('', { runScripts: 'outside-only' }).window;
    const session = {};
    const listeners = {};
    const calls = { created: [], injected: [] };
    ctx.importScripts = () => ctx.eval(compose);
    ctx.chrome = {
        runtime: { id: 'ext', onMessage: { addListener: fn => { listeners.message = fn; } } },
        permissions: { contains: async () => granted, onAdded: { addListener: fn => { listeners.added = fn; } } },
        storage: {
            local: { get: async () => ({ cv: { base64: CV.base64, name: CV.fileName, type: CV.mimeType } }) },
            session: { get: async key => ({ [key]: session[key] }), set: async values => Object.assign(session, values), remove: async key => { delete session[key]; } }
        },
        tabs: {
            create: async options => { calls.created.push(options.url); return { id: 5 }; },
            get: async () => ({ id: 5, status: 'complete', url: 'https://mail.google.com/mail/?view=cm' })
        },
        scripting: {
            executeScript: async ({ files, args }) => {
                calls.injected.push(files ? files[0] : args[0].fileName);
                return files ? [] : [{ result: { attached: true, method: 'input' } }];
            }
        }
    };
    ctx.eval(read('background.js'));
    return { ctx, session, listeners, calls };
}

it('background: opens the Gmail draft once and attaches the saved CV', async () => {
    const { session, listeners, calls } = backgroundWorker();
    session.pendingGmail = { to: 'priya@nimbuscloud.io', subject: 'Application', body: 'Hello' };
    // The popup's message and Chrome's "permission added" can both arrive: still one email.
    listeners.message({ type: 'open-gmail' }, { id: 'ext' });
    listeners.added({ origins: ['https://mail.google.com/*'] });
    await until(() => session.lastGmailAttach);
    assert.equal(calls.created.length, 1);
    assert.match(calls.created[0], /^https:\/\/mail\.google\.com\/mail\/\?view=cm.*to=priya%40nimbuscloud\.io/);
    assert.deepEqual(calls.injected, ['lib/gmailAttach.js', 'Asha-Verma-CV.pdf']);
    assert.equal(session.pendingGmail, undefined);
    assert.equal(session.lastGmailAttach.attached, true);

    // Messages from other extensions/pages are ignored.
    session.pendingGmail = { to: 'x@y.io', subject: 's', body: 'b' };
    listeners.message({ type: 'open-gmail' }, { id: 'someone-else' });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(calls.created.length, 1);
});

it('popup: Open in Gmail with a saved CV asks for Gmail access and hands the draft to the background', async () => {
    const { win, calls, session } = popupWindow({ cv: { base64: CV.base64, name: CV.fileName, type: CV.mimeType } });
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = 'Hiring React Developer at Orbit Labs. Mail resume to jobs@orbitlabs.dev';
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden);
    $('post-gmail').click();
    await until(() => calls.messages.length > 0);
    assert.equal(calls.requested, 1);
    assert.equal(session.pendingGmail.to, 'jobs@orbitlabs.dev');
    assert.deepEqual({ ...calls.messages[0] }, { type: 'open-gmail' });
    assert.equal(calls.created.length, 0, 'the background opens Gmail, not the popup');
});

it('popup: without a CV, or if Gmail access is refused, Gmail still opens (attach by hand)', async () => {
    let popup = popupWindow();
    let $ = id => popup.win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = 'Hiring React Developer at Orbit Labs. Mail resume to jobs@orbitlabs.dev';
    $('paste-form').dispatchEvent(new popup.win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden);
    $('post-gmail').click();
    await until(() => popup.calls.created.length > 0);
    assert.equal(popup.calls.requested, 0);
    assert.match(popup.calls.created[0].url, /mail\.google\.com/);

    popup = popupWindow({ granted: false, grant: false, cv: { base64: CV.base64, name: CV.fileName, type: CV.mimeType } });
    $ = id => popup.win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = 'Hiring React Developer at Orbit Labs. Mail resume to jobs@orbitlabs.dev';
    $('paste-form').dispatchEvent(new popup.win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden);
    $('post-gmail').click();
    await until(() => popup.calls.created.length > 0);
    assert.equal(popup.session.pendingGmail, undefined);
    assert.equal(popup.calls.messages.length, 0);
    assert.match($('result').textContent, /paperclip/);
});

it('Gmail opens in the account from the profile (the "From" address)', () => {
    const win = page('');
    const { sendingAccount, gmailComposeUrl } = win.ApplyCompose;
    assert.equal(sendingAccount({ email: 'Ansh.G@Gmail.com' }), 'ansh.g@gmail.com');
    assert.equal(sendingAccount({ email: 'me@yahoo.com' }), '', 'not a Google address: Chrome\'s default Gmail account');
    assert.equal(sendingAccount({ email: 'me@yahoo.com', gmailAccount: 'me@company.in' }), 'me@company.in', 'chosen account wins (Workspace)');
    assert.equal(sendingAccount({ email: 'x@gmail.com', gmailAccount: 'not an email' }), 'x@gmail.com');
    assert.equal(sendingAccount(undefined), '');

    const url = new URL(gmailComposeUrl({ to: 'hr@acme.io', subject: 'Hi', body: 'B', from: 'ansh.g@gmail.com' }));
    assert.equal(url.searchParams.get('authuser'), 'ansh.g@gmail.com');
    assert.equal(url.searchParams.get('to'), 'hr@acme.io');
    assert.equal(new URL(gmailComposeUrl({ to: 'hr@acme.io', subject: 'Hi', body: 'B' })).searchParams.has('authuser'), false);
});

it('popup: the Gmail draft carries the profile\'s Gmail account', async () => {
    const { win, calls, session, local } = popupWindow({ cv: { base64: CV.base64, name: CV.fileName, type: CV.mimeType } });
    local.profile = { ...profile, email: 'asha.verma@gmail.com' };
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-url').value = 'Hiring React Developer at Orbit Labs. Mail resume to jobs@orbitlabs.dev';
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    await until(() => !$('post-panel').hidden);
    $('post-gmail').click();
    await until(() => calls.messages.length > 0);
    assert.equal(session.pendingGmail.from, 'asha.verma@gmail.com');
});

const WHATSAPP = `🚀 *We are Hiring!* 🚀

*Position:* Salesforce Developer
*Company:* Bluefin Softech
*Experience:* 1-3 years
*Skills:* Apex, LWC, SOQL, _Flows_
📍 Jaipur (Hybrid)

Interested candidates share CV at *careers [at] bluefinsoftech [dot] com*
Apply: https://bluefinsoftech.example/jobs/sf-dev`;

it('reads a WhatsApp-style job message: formatting, [at]/[dot] emails, role and company', () => {
    const win = page('');
    const post = win.ApplyCompose.parsePost(WHATSAPP);
    assert.deepEqual([...post.emails], ['careers@bluefinsoftech.com']);
    assert.equal(post.title, 'Salesforce Developer');
    assert.equal(post.company, 'Bluefin Softech');
    assert.match(post.experience, /1-3 years/);
    // Underscores inside real emails are kept.
    assert.deepEqual([...win.ApplyCompose.extractEmails('mail hr_team@acme.io now')], ['hr_team@acme.io']);
    assert.deepEqual([...win.ApplyCompose.parsePost('_Hiring_ QA Tester, mail hr_team@acme.io').emails], ['hr_team@acme.io']);
});

it('popup: pasted description in the text box writes the email, keeps the apply link, needs no permission', async () => {
    const { win, calls } = popupWindow({ granted: false });
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-text').value = WHATSAPP;
    $('paste-text').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
    await until(() => !$('post-panel').hidden);
    assert.equal($('post-email').value, 'careers@bluefinsoftech.com');
    assert.equal($('post-title').value, 'Salesforce Developer');
    assert.equal($('post-company').value, 'Bluefin Softech');
    assert.match($('post-body').value, /Salesforce Developer/);
    assert.match($('post-meta').textContent, /text you pasted/);
    assert.equal(calls.requested, 0);
    assert.equal(calls.created.length, 0);

    // The apply link inside the message is what "My applications" records.
    $('post-gmail').click();
    await until(() => calls.created.length > 0);
    const local = await win.chrome.storage.local.get('applications');
    assert.equal(local.applications[0].url, 'https://bluefinsoftech.example/jobs/sf-dev');
    assert.equal(local.applications[0].company, 'Bluefin Softech');
});

it('popup: empty or too-short paste gives a clear message', async () => {
    const { win } = popupWindow();
    const $ = id => win.document.getElementById(id);
    await until(() => !$('main').hidden);
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    assert.match($('result').textContent, /Paste a LinkedIn link or a job description/);
    $('paste-text').value = 'hiring';
    $('paste-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
    assert.match($('result').textContent, /too short/);
});
