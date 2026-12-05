import test from 'node:test';
import assert from 'node:assert/strict';

import { matchJobLink, parseJobAlertHtml, unwrapUrl } from '../src/collectors/gmailAlertParser.js';
import { extractHtml, normalize } from '../src/collectors/gmailAlerts.js';
import { decrypt, encrypt } from '../src/integrations/gmail/tokenStore.js';

/*
 * NOTE: these alert emails are SYNTHETIC, modelled on the general layout of
 * LinkedIn / Naukri / Indeed alerts. Real layouts must be verified against an
 * actual alert email before relying on the parser (see summary).
 */

const LINKEDIN = `
<table><tr><td>
  <table><tr><td>
    <a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc&refId=x">Salesforce Developer</a>
    <p>Acme Technologies · Jaipur, Rajasthan, India (On-site)</p>
    <p>Actively recruiting</p>
    <a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trk=apply">View job</a>
  </td></tr></table>
  <table><tr><td>
    <a href="https://www.linkedin.com/comm/jobs/view/4099999999/">Senior Java Developer</a>
    <p>Other Corp · Pune, Maharashtra, India</p>
  </td></tr></table>
  <a href="https://www.linkedin.com/comm/jobs/search?keywords=salesforce">See all jobs</a>
</td></tr></table>`;

const NAUKRI = `
<div>
  <div>
    <a href="https://click.naukri.com/r?url=https%3A%2F%2Fwww.naukri.com%2Fjob-listings-salesforce-lwc-developer-beta-soft-jaipur-2-to-5-years-101125012345%3Fsrc%3Djobalert">Salesforce LWC Developer</a>
    <span>Beta Soft Pvt Ltd</span>
    <span>2-5 Yrs</span>
    <span>₹ 4-7 Lacs PA</span>
    <span>Jaipur</span>
  </div>
</div>`;

const INDEED = `
<table><tr><td>
  <a href="https://in.indeed.com/rc/clk?jk=0123456789abcdef&from=ja&utm_source=x">Salesforce Apex Developer</a>
  <div>Gamma Systems</div>
  <div>Remote</div>
</td></tr></table>`;

test('unwrapUrl follows redirect wrappers', () => {
    assert.equal(
        unwrapUrl('https://click.example.com/r?url=https%3A%2F%2Fwww.naukri.com%2Fjob-listings-x-123456789012'),
        'https://www.naukri.com/job-listings-x-123456789012'
    );
});

test('matchJobLink recognises each platform and builds a clean URL', () => {
    assert.deepEqual(matchJobLink('https://www.linkedin.com/jobs/view/4012345678/?trk=1'), {
        platform: 'LinkedIn', id: '4012345678', url: 'https://www.linkedin.com/jobs/view/4012345678/'
    });
    assert.equal(matchJobLink('https://in.indeed.com/viewjob?jk=0123456789ABCDEF').id, '0123456789abcdef');
    assert.equal(matchJobLink('https://www.linkedin.com/comm/jobs/search?keywords=x'), null);
});

test('LinkedIn alert: one entry per job, title/company/location extracted', () => {
    const jobs = parseJobAlertHtml(LINKEDIN);

    assert.equal(jobs.length, 2);
    const [first] = jobs;
    assert.equal(first.title, 'Salesforce Developer');
    assert.equal(first.company, 'Acme Technologies');
    assert.equal(first.location, 'Jaipur, Rajasthan, India (On-site)');
    assert.equal(first.jobUrl, 'https://www.linkedin.com/jobs/view/4012345678/');
});

test('Naukri alert: experience and salary captured, redirect unwrapped', () => {
    const [job] = parseJobAlertHtml(NAUKRI);

    assert.equal(job.platform, 'Naukri');
    assert.equal(job.title, 'Salesforce LWC Developer');
    assert.equal(job.company, 'Beta Soft Pvt Ltd');
    assert.equal(job.experience, '2-5 Yrs');
    assert.equal(job.salary, '₹ 4-7 Lacs PA');
    assert.equal(job.location, 'Jaipur');
    assert.equal(job.jobUrl, 'https://www.naukri.com/job-listings-salesforce-lwc-developer-beta-soft-jaipur-2-to-5-years-101125012345');
});

test('Indeed alert', () => {
    const [job] = parseJobAlertHtml(INDEED);
    assert.equal(job.platform, 'Indeed');
    assert.equal(job.company, 'Gamma Systems');
    assert.equal(job.location, 'Remote');
});

test('normalize drops non-Salesforce titles and marks snippet-only', () => {
    const [salesforceJob, javaJob] = parseJobAlertHtml(LINKEDIN);

    assert.equal(normalize(javaJob), null);

    const job = normalize(salesforceJob);
    assert.equal(job.source, 'LinkedIn (Gmail alert)');
    assert.equal(job.descriptionComplete, false);
    assert.equal(job.workMode, 'Onsite');
});

test('extractHtml finds the text/html part in a multipart Gmail payload', () => {
    const encoded = Buffer.from('<p>hi</p>').toString('base64url');
    const payload = {
        mimeType: 'multipart/alternative',
        parts: [
            { mimeType: 'text/plain', body: { data: Buffer.from('hi').toString('base64url') } },
            { mimeType: 'text/html', body: { data: encoded } }
        ]
    };

    assert.equal(extractHtml(payload), '<p>hi</p>');
});

test('token store: AES-256-GCM round trip, tamper detected', () => {
    const key = 'a'.repeat(64);
    const envelope = encrypt({ refresh_token: 'r1' }, key);

    assert.deepEqual(decrypt(envelope, key), { refresh_token: 'r1' });
    assert.ok(!JSON.stringify(envelope).includes('r1'));

    const tampered = { ...envelope, data: Buffer.from('x').toString('base64') };
    assert.throws(() => decrypt(tampered, key));
    assert.throws(() => encrypt({}, 'short'), /TOKEN_ENCRYPTION_KEY/);
});
