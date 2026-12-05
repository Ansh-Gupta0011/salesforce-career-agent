import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

/*
 * Runs the real extension scripts inside a simulated browser page (jsdom).
 * The forms imitate the structures used by job portals (explicit labels,
 * aria-labels, wrapper divs, selects) — not copies of any specific site.
 */

const rulesSource = fs.readFileSync(new URL('../extension/fieldRules.js', import.meta.url), 'utf8');
const autofillSource = fs.readFileSync(new URL('../extension/autofill.js', import.meta.url), 'utf8');

const profile = {
    fullName: 'Test Candidate', firstName: 'Test', lastName: 'Candidate', email: 'me@gmail.com',
    phone: '+91 98765 43210', city: 'Jaipur', currentRole: 'Salesforce Developer', qualification: 'MCA',
    totalExperienceYears: 1.8, salesforceExperienceYears: 1.8, expectedCtc: { minLpa: 5, maxLpa: 6 },
    noticePeriodDays: 30, skills: ['Apex', 'LWC'], coverNote: 'I am a Salesforce Developer with 1.8 years of experience.'
};

function page(html) {
    const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { runScripts: 'outside-only', url: 'https://jobs.example.org/apply/1' });
    dom.window.eval(rulesSource);
    dom.window.eval(autofillSource);
    return dom.window;
}

const FORM = `
<form id="apply" action="/submit">
  <label for="fn">First name</label><input id="fn" required>
  <label for="ln">Last name</label><input id="ln" required>
  <div><span>Email address</span><input type="email" name="e1" required></div>
  <input aria-label="Mobile phone number" type="tel" required>
  <label>City <input name="city"></label>
  <label for="yrs">How many years of work experience do you have?</label><input id="yrs" type="number" required>
  <label for="sf">How many years of work experience do you have with Salesforce?</label><input id="sf" type="number" step="0.1">
  <label for="lwc">How many years of work experience do you have with Lightning Web Components?</label><input id="lwc" type="number" required>
  <label for="cur">Current CTC</label><input id="cur" required>
  <label for="exp">Expected CTC (in Lakhs)</label><input id="exp" type="number">
  <label for="np">Notice Period</label>
  <select id="np" required><option value="">Select</option><option value="0">Immediate</option><option value="15">15 Days or less</option><option value="30">1 Month</option><option value="60">2 Months</option></select>
  <label for="cover">Cover letter</label><textarea id="cover"></textarea>
  <label for="prefilled">Full name</label><input id="prefilled" value="Name typed by user">
  <div style="display:none"><label for="hid">Phone</label><input id="hid"></div>
  <label for="relocate">Willing to relocate?</label><input id="relocate" type="checkbox" required>
  <label for="resume">Upload your resume</label><input id="resume" type="file" accept=".pdf">
  <button type="submit">Submit application</button>
</form>`;

test('fills profile facts, leaves unknowns for the user, never submits', () => {
    const window = page(FORM);
    const doc = window.document;

    let submitted = false;
    doc.getElementById('apply').addEventListener('submit', event => { submitted = true; event.preventDefault(); });
    doc.querySelector('button[type=submit]').addEventListener('click', () => { submitted = true; });

    const inputEvents = [];
    doc.addEventListener('input', event => inputEvents.push(event.target.id || event.target.name || event.target.getAttribute('aria-label')), true);

    const report = window.CareerAgentAutofill.fill(profile);

    assert.equal(doc.getElementById('fn').value, 'Test');
    assert.equal(doc.getElementById('ln').value, 'Candidate');
    assert.equal(doc.querySelector('[name=e1]').value, 'me@gmail.com');
    assert.equal(doc.querySelector('[aria-label="Mobile phone number"]').value, '9876543210');
    assert.equal(doc.querySelector('[name=city]').value, 'Jaipur');
    assert.equal(doc.getElementById('yrs').value, '2', 'integer field: 1.8 rounds to 2');
    assert.equal(doc.getElementById('sf').value, '1.8', 'decimal field keeps 1.8');
    assert.equal(doc.getElementById('exp').value, '6');
    assert.equal(doc.getElementById('np').value, '30');
    assert.match(doc.getElementById('cover').value, /Salesforce Developer/);

    // Never guessed
    assert.equal(doc.getElementById('lwc').value, '', 'skill-specific years left blank');
    assert.equal(doc.getElementById('cur').value, '', 'current CTC left blank');
    assert.equal(doc.getElementById('relocate').checked, false, 'checkboxes untouched');

    // Never overwritten / never hidden
    assert.equal(doc.getElementById('prefilled').value, 'Name typed by user');
    assert.equal(doc.getElementById('hid').value, '');

    assert.equal(submitted, false, 'never submits or clicks');
    assert.ok(inputEvents.includes('fn') && inputEvents.includes('np'), 'input events fired for framework forms');

    assert.equal(report.filled.length, 10);
    assert.ok(report.needsYou.some(label => /Lightning Web Components/.test(label)));
    assert.ok(report.needsYou.some(label => /Current CTC/.test(label)));
    assert.equal(doc.getElementById('fn').getAttribute('data-career-agent-filled'), 'firstName');
});

test('running autofill twice changes nothing the second time', () => {
    const window = page(FORM);
    window.CareerAgentAutofill.fill(profile);
    window.document.getElementById('fn').value = 'Edited by user';
    const second = window.CareerAgentAutofill.fill(profile);
    assert.equal(second.filled.length, 0);
    assert.equal(window.document.getElementById('fn').value, 'Edited by user');
});

test('React-style controlled input receives the value through the native setter', () => {
    const window = page('<label for="x">Email</label><input id="x">');
    const input = window.document.getElementById('x');
    // Simulate React overriding the instance value property.
    let reactValue = '';
    Object.defineProperty(input, 'value', { configurable: true, get: () => reactValue, set: value => { reactValue = `instance:${value}`; } });
    let seenByHandler = null;
    input.addEventListener('input', () => { seenByHandler = window.HTMLInputElement.prototype.__lookupGetter__('value').call(input); });

    window.CareerAgentAutofill.fill(profile);
    assert.equal(seenByHandler, 'me@gmail.com', 'prototype setter used, so the framework sees the real value');
});

test('attach CV puts the PDF into the resume file input', () => {
    const window = page(FORM);
    // jsdom has no DataTransfer (Chrome does); provide the minimal API the script uses.
    window.DataTransfer = class {
        constructor() { this.list = []; this.items = { add: file => this.list.push(file) }; }
        get files() { return this.list; }
    };
    const input = window.document.getElementById('resume');
    Object.defineProperty(input, 'files', { writable: true, value: null });

    let changed = false;
    input.addEventListener('change', () => { changed = true; });

    const pdfBytes = Buffer.from('%PDF-1.4 cv');
    const result = window.CareerAgentAutofill.attachCv({ base64: pdfBytes.toString('base64'), fileName: 'Test_CV.pdf' });

    assert.equal(result.attached, true);
    assert.equal(input.files[0].name, 'Test_CV.pdf');
    assert.equal(input.files[0].type, 'application/pdf');
    assert.equal(input.files[0].size, pdfBytes.length);
    assert.equal(changed, true);
});

test('attach CV: clear message when the page has no upload field or no file API', () => {
    const noField = page('<label>Name <input></label>');
    assert.match(noField.CareerAgentAutofill.attachCv({ base64: 'JVBERg==', fileName: 'cv.pdf' }).reason, /No CV\/resume upload field/);

    const noApi = page(FORM); // jsdom: DataTransfer missing
    assert.match(noApi.CareerAgentAutofill.attachCv({ base64: 'JVBERg==', fileName: 'cv.pdf' }).reason, /upload your CV with the site/);
});

test('practice form (/demo/apply-form): step 1, then step 2, exactly as the user will see it', async () => {
    const { DEMO_PAGE } = await import('../src/routes/demo.js');
    const dom = new JSDOM(DEMO_PAGE, { runScripts: 'outside-only', url: 'http://localhost:5050/demo/apply-form' });
    const window = dom.window;
    window.eval(rulesSource);
    window.eval(autofillSource);
    const $ = id => window.document.getElementById(id);

    const step1 = window.CareerAgentAutofill.fill(profile);
    // Array.from: the report is created inside jsdom's realm.
    assert.deepEqual(Array.from(step1.filled, item => item.key).sort(), ['city', 'email', 'firstName', 'lastName', 'phone']);
    assert.equal($('sf').value, '', 'step 2 is hidden, so it is not filled yet');

    // User clicks "Next"
    $('step1').classList.add('hidden');
    $('step2').classList.remove('hidden');

    const step2 = window.CareerAgentAutofill.fill(profile);
    assert.equal($('total').value, '2');
    assert.equal($('sf').value, '1.8');
    assert.equal($('ectc').value, '6');
    assert.equal($('notice').value, '1 Month');
    assert.equal($('edu').value, 'Post Graduate');
    assert.match($('why').value, /Salesforce Developer/);

    assert.equal($('lwc').value, '');
    assert.equal($('cctc').value, '');
    assert.equal($('li').value, '');
    assert.ok(step2.needsYou.some(label => /Lightning Web Components/.test(label)));
    assert.ok(step2.needsYou.some(label => /Current CTC/.test(label)));
});

test('post text: reads the post body, not the comments (commenters\' emails are never picked up)', () => {
    const window = page(`
      <main>
        <div data-urn="urn:li:activity:7260000000000000000">
          <div class="update-components-text">We're hiring a Salesforce Developer (1-3 yrs) in Jaipur. Share your CV at talent@nimbuscloud.in</div>
          <section class="comments">
            <article>Interested! My email is candidate.one@gmail.com</article>
          </section>
        </div>
      </main>`);
    const post = window.CareerAgentAutofill.postText();
    assert.equal(post.from, 'post');
    assert.match(post.text, /talent@nimbuscloud\.in/);
    assert.doesNotMatch(post.text, /candidate\.one@gmail\.com/);
});

test('post text: the user\'s selection wins; otherwise the page text', () => {
    const window = page('<main><p id="p">Hiring Salesforce Developer, mail careers@acme.in today please</p><p>Other text</p></main>');
    const range = window.document.createRange();
    range.selectNodeContents(window.document.getElementById('p'));
    window.getSelection().addRange(range);
    const selected = window.CareerAgentAutofill.postText();
    assert.equal(selected.from, 'selection');
    assert.equal(selected.text, 'Hiring Salesforce Developer, mail careers@acme.in today please');

    window.getSelection().removeAllRanges();
    assert.equal(window.CareerAgentAutofill.postText().from, 'page');
});

test('banner and page info', () => {
    const window = page('<main><h1>Salesforce Developer</h1><p>Apex and LWC role in Jaipur.</p></main>');
    window.document.title = 'Salesforce Developer | Acme | LinkedIn';
    const banner = window.CareerAgentAutofill.showBanner({ filled: [1, 2], needsYou: ['Current CTC'] });
    assert.match(banner.textContent, /filled 2 field\(s\).*1 required field\(s\) need your answer.*submit on the site yourself/);
    const info = window.CareerAgentAutofill.pageInfo();
    assert.equal(info.title, 'Salesforce Developer');
    assert.match(info.description, /Apex and LWC/);
});
