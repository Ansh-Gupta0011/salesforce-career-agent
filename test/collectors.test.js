import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
    extractContactEmails,
    finalizeJob,
    htmlToText,
    inferEmploymentType,
    inferWorkMode,
    isIndiaLocation,
    isSalesforceRelated,
    lpaFromAnnualInr
} from '../src/collectors/normalize.js';
import salesforce, { normalize as normalizeSalesforce } from '../src/collectors/salesforceCareers.js';
import { normalize as normalizeAdzuna } from '../src/collectors/adzuna.js';
import { normalize as normalizeJooble } from '../src/collectors/jooble.js';
import { normalize as normalizeGreenhouse } from '../src/collectors/greenhouse.js';
import { normalize as normalizeLever } from '../src/collectors/lever.js';
import { redact } from '../src/utils/http.js';

const feed = JSON.parse(fs.readFileSync(new URL('./fixtures/salesforce-feed-sample.json', import.meta.url)));

// ---------- helpers ----------

test('htmlToText keeps block line breaks and decodes entities', () => {
    const text = htmlToText('<p>Required:</p><ul><li>3+ years&nbsp;Apex</li><li>LWC &amp; SOQL</li></ul>');
    assert.equal(text, 'Required:\n• 3+ years Apex\n• LWC & SOQL');
});

test('htmlToText handles double-encoded HTML (Greenhouse style)', () => {
    assert.equal(htmlToText('&lt;p&gt;Build &lt;strong&gt;Apex&lt;/strong&gt;&lt;/p&gt;'), 'Build Apex');
});

test('isIndiaLocation', () => {
    assert.ok(isIndiaLocation('India - Bangalore'));
    assert.ok(isIndiaLocation('Jaipur, Rajasthan'));
    assert.ok(!isIndiaLocation('Ireland - Dublin'));
});

test('isSalesforceRelated: title or two signals in description', () => {
    assert.ok(isSalesforceRelated('SFDC Developer', ''));
    assert.ok(isSalesforceRelated('Software Engineer', 'Build Apex classes and LWC components'));
    assert.ok(!isSalesforceRelated('Java Developer', 'Our CRM is Salesforce.'));
});

test('inferWorkMode prefers explicit, then title/location, then description', () => {
    assert.equal(inferWorkMode({ explicit: 'remote' }), 'Remote');
    assert.equal(inferWorkMode({ title: 'Salesforce Dev (Hybrid)' }), 'Hybrid');
    assert.equal(inferWorkMode({ description: 'This is a fully remote role.' }), 'Remote');
    assert.equal(inferWorkMode({ description: 'Remote collaboration tools' }), 'Unknown');
});

test('inferEmploymentType', () => {
    assert.equal(inferEmploymentType('Full time'), 'Full-time');
    assert.equal(inferEmploymentType('full_time permanent'), 'Full-time');
    assert.equal(inferEmploymentType('contract'), 'Contract');
    assert.equal(inferEmploymentType(''), 'Unknown');
});

test('extractContactEmails ignores no-reply and image names', () => {
    assert.deepEqual(
        extractContactEmails('Send CV to HR@Acme.in. Not noreply@acme.in or logo@2x.png'),
        ['hr@acme.in']
    );
});

test('lpaFromAnnualInr', () => {
    assert.equal(lpaFromAnnualInr(550000), 5.5);
    assert.equal(lpaFromAnnualInr(0), undefined);
});

test('finalizeJob rejects missing title / bad URL and fills derived fields', () => {
    assert.equal(finalizeJob({ title: '', company: 'A', jobUrl: 'x', source: 's' }).ok, false);

    const { ok, job } = finalizeJob({
        title: 'Salesforce Developer (Remote)',
        company: 'Acme',
        jobUrl: 'https://acme.com/jobs/1',
        source: 'Test',
        description: 'Email careers@acme.com'
    });

    assert.ok(ok);
    assert.deepEqual(job.contactEmails, ['careers@acme.com']);
    assert.equal(job.workMode, 'Remote');
});

test('redact hides API keys in URLs', () => {
    assert.equal(redact('https://x.com/s?app_id=1&app_key=secret'), 'https://x.com/s?app_id=***&app_key=***');
    assert.equal(redact('https://jooble.org/api/abc123'), 'https://jooble.org/api/***');
});

// ---------- Salesforce Careers (real feed records) ----------

test('Salesforce: normalizes real India postings with requisition ID', () => {
    const [developer, consultant, multiLocation] = feed.Report_Entry;

    const job = normalizeSalesforce(developer);
    const checked = finalizeJob(job);
    assert.ok(checked.ok, checked.error);
    assert.equal(job.sourceJobId, 'JR354838');
    assert.equal(job.company, 'Salesforce');
    assert.equal(job.employmentType, 'Full-time');
    assert.ok(job.description.length > 200);
    assert.ok(job.description.includes('\n'), 'line breaks preserved');

    assert.equal(normalizeSalesforce(consultant).sourceJobId, 'JR357535');
    assert.deepEqual(normalizeSalesforce(multiLocation).additionalLocations, ['India - Pune', 'India - Gurgaon']);
});

test('Salesforce: fetch keeps India only and declares a complete scope', async () => {
    const http = { get: async () => feed };
    const log = { info() {}, warn() {} };

    const result = await salesforce.fetch({ http, log });

    assert.equal(result.items.length, 3, 'Dublin posting filtered out');
    assert.deepEqual(result.completeScopes, [{ source: 'Salesforce Careers' }]);
});

test('Salesforce: falls back to backup URL', async () => {
    let calls = 0;
    const http = {
        get: async () => {
            calls++;
            if (calls === 1) throw new Error('HTTP 503');
            return feed;
        }
    };

    const result = await salesforce.fetch({ http, log: { info() {}, warn() {} } });
    assert.equal(calls, 2);
    assert.equal(result.items.length, 3);
});

// ---------- API sources (fixtures follow each provider's documented response shape) ----------

test('Adzuna: normalizes result, ignores predicted salary, filters non-Salesforce', () => {
    const job = normalizeAdzuna({
        id: '4711',
        title: '<strong>Salesforce</strong> Developer',
        company: { display_name: 'Acme Tech' },
        location: { display_name: 'Jaipur, Rajasthan' },
        description: 'Apex, LWC and SOQL experience required…',
        redirect_url: 'https://www.adzuna.in/land/ad/4711?se=abc',
        created: '2026-11-10T08:00:00Z',
        salary_min: 500000,
        salary_max: 700000,
        salary_is_predicted: '0',
        contract_time: 'full_time'
    });

    assert.equal(job.title, 'Salesforce Developer');
    assert.equal(job.descriptionComplete, false);
    assert.deepEqual(job.salaryRange, { minLpa: 5, maxLpa: 7, currency: 'INR' });
    assert.ok(finalizeJob(job).ok);

    const predicted = normalizeAdzuna({ id: '1', title: 'Salesforce Dev', redirect_url: 'https://a.in/1', salary_min: 1, salary_is_predicted: '1' });
    assert.equal(predicted.salaryRange, undefined);

    assert.equal(normalizeAdzuna({ id: '2', title: 'Java Developer', description: 'Spring Boot' }), null);
});

test('Jooble: normalizes result', () => {
    const job = normalizeJooble({
        id: -123456789,
        title: 'LWC Developer',
        company: 'Beta Soft',
        location: 'Remote',
        snippet: '&nbsp;Lightning Web Components...',
        link: 'https://jooble.org/desc/-123456789',
        updated: '2026-11-09T00:00:00.000',
        type: 'Full-time'
    });

    assert.equal(job.sourceJobId, '-123456789');
    assert.equal(job.employmentType, 'Full-time');
    assert.ok(finalizeJob(job).ok);
});

test('Greenhouse: India + Salesforce only, namespaced id', () => {
    const base = {
        id: 99,
        title: 'Salesforce Engineer',
        absolute_url: 'https://boards.greenhouse.io/acme/jobs/99',
        content: '&lt;p&gt;Apex and LWC&lt;/p&gt;',
        updated_at: '2026-11-01T00:00:00Z',
        _board: 'acme',
        _company: 'Acme'
    };

    const job = normalizeGreenhouse({ ...base, location: { name: 'Hyderabad, India' } });
    assert.equal(job.sourceJobId, 'acme:99');
    assert.equal(job.description, 'Apex and LWC');

    assert.equal(normalizeGreenhouse({ ...base, location: { name: 'Austin, TX' } }), null);
});

test('Lever: builds description from lists and uses workplaceType', () => {
    const job = normalizeLever({
        id: 'abc-123',
        text: 'Salesforce Developer',
        categories: { location: 'Pune', commitment: 'Full-time', allLocations: ['Pune', 'Jaipur'] },
        descriptionPlain: 'Join our CRM team.',
        lists: [{ text: 'Requirements', content: '<li>2+ years Apex</li><li>LWC</li>' }],
        additionalPlain: 'Apply at careers@acme.io',
        hostedUrl: 'https://jobs.lever.co/acme/abc-123',
        createdAt: 1762992000000,
        workplaceType: 'hybrid',
        _site: 'acme',
        _company: 'Acme'
    });

    assert.match(job.description, /Requirements\n• 2\+ years Apex/);
    assert.equal(job.workMode, 'Hybrid');
    assert.deepEqual(job.additionalLocations, ['Jaipur']);

    const { job: finalized } = finalizeJob(job);
    assert.deepEqual(finalized.contactEmails, ['careers@acme.io']);
});
