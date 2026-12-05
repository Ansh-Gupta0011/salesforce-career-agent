import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { extractExperience, parseExperienceField } from '../src/intelligence/experience.js';

/*
 * Experience parser validation.
 *
 * Part A: REAL Salesforce India job descriptions (test/fixtures/real-salesforce-jds.json,
 * taken from the public Salesforce Careers feed). Expected values were labelled by
 * hand from each posting's requirement lines.
 * Part B: the spec's examples and format edge cases.
 */

const realJds = JSON.parse(fs.readFileSync(new URL('./fixtures/real-salesforce-jds.json', import.meta.url)));
const byId = Object.fromEntries(realJds.map(jd => [jd.id, jd]));

import { LABELS } from './fixtures/real-jd-labels.js';

for (const [id, [overall, salesforce]] of Object.entries(LABELS)) {
    test(`real JD ${id} (${byId[id]?.title}) -> overall ${overall ?? 'Unverified'}`, () => {
        assert.ok(byId[id], `fixture ${id} missing`);

        const result = extractExperience({ description: byId[id].description });

        assert.equal(
            result.overallMinYears,
            overall,
            `got ${result.overallMinYears}; evidence: ${result.evidence}\nstatements: ${JSON.stringify(result.statements.map(s => [s.minYears, s.kind, s.required]))}`
        );

        if (overall === null) assert.equal(result.confidence, 'Unverified');
        if (salesforce !== undefined) assert.equal(result.salesforceMinYears, salesforce, 'salesforce years');
    });
}

test('robust to squashed text: every real JD parses the same with all line breaks removed', () => {
    // Mimics the original collector, which stripped HTML with no separators
    // ("...Communications Cloud7+ years as a Lead Developer...").
    const wrong = Object.entries(LABELS)
        .map(([id, [overall]]) => [id, overall, extractExperience({ description: byId[id].description.split('\n').join('') }).overallMinYears])
        .filter(([, expected, got]) => expected !== got);

    assert.deepEqual(wrong, []);
});

test('real-JD accuracy summary is 100%', () => {
    const wrong = Object.entries(LABELS).filter(([id, [overall]]) =>
        extractExperience({ description: byId[id].description }).overallMinYears !== overall
    );
    assert.deepEqual(wrong.map(([id]) => id), []);
});

// ---------- Part B: spec examples and edge cases ----------

const cases = [
    ['spec: hands-on SF vs overall', '2+ years hands-on Salesforce delivery and 7+ years as a Lead Developer overall.', 7],
    ['spec: range + config', '5–8 years Salesforce delivery experience and 3+ years Marketing Cloud configuration.', 5],
    ['spec: dev + client-facing', '5+ years technology development experience and 3+ years client-facing consulting.', 5],
    ['decimal', 'Candidates with 1.5+ years of Salesforce development experience.', 1.5],
    ['range with spaces', 'Experience: 3 - 5 years in Apex and LWC.', 3],
    ['"to" range', 'We need 2 to 4 years of experience.', 2],
    ['number word', 'At least two years of experience with Apex.', 2],
    ['yrs abbreviation', 'Exp: 4+ yrs in Salesforce', 4],
    ['10+ years', 'You bring 10+ years of software engineering experience.', 10],
    ['no punctuation between requirements', '3+ years Apex experience 5+ years total IT experience', 5],
    // Exact text stored by the original collector for JR361950 (HTML stripped with no separators):
    ['glued to previous word (real stored text)', 'If...2+ years hands-on Salesforce delivery in Revenue Cloud or Financial Cloud or Health Cloud or Communications Cloud7+ years as a Lead Developer overall doing solution design in a mid to large-sized organization.', 7],
    // Real stored text (JR358505 / Analytics): sentence period glued to the next number.
    ['period glued to number (real stored text)', "You're Our Person If...Bachelor's degree or foreign equivalent.5+ years of technology development experience, with 3+ years in client-facing consulting.", 5],
    ['heading glued to number (real stored text)', 'within the team.You\'re Our Person If...5+ years of experience building dashboards.EXPERIENCE REQUIREMENTS3+ years of end-to-end implementation experience', 5],
    // Real stored text (Informatica Success Guide): previous bullet's "preferred" glued on.
    ['glued "preferred" from previous bullet does not make it preferred', 'Hands-on knowledge of Informatica products strongly preferred3-5 yrs experience preferably in the enterprise SaaS space', 3],
    ['"Business Intelligence" is not company history', 'Requirements\n• 10+ years of general experience in Business Intelligence, analytics, and data platform solutions.', 10],
    ['decimal still parsed', 'Minimum 1.5 years of Salesforce experience.', 1.5],
    ['requisition-like codes are not years', 'Ref JR347355 years of growth ahead. Requirements: 2+ years Apex.', 2],
    ['HTML entities already decoded upstream', 'Required:\n• 2&#8211;4 years'.replace('&#8211;', '–') + ' of experience', 2],
    ['company history ignored', 'For over 25 years we have led CRM innovation.\nRequirements:\n• 2+ years of Apex experience', 2],
    ['about section ignored', 'About Us\nWe have 20 years of history.\nRequirements\n• 1+ years Salesforce experience', 1],
    ['5-year plan ignored', 'Our 5-year plan is ambitious. 2+ years of experience required.', 2],
    ['preferred only -> Unverified', 'Preferred: 3+ years of Salesforce experience.', null],
    ['preferred does not raise required', '2+ years of Apex experience. 5+ years of Marketing Cloud experience is a plus.', 2],
    ['nothing stated -> Unverified', 'Build LWC components and Apex classes.', null]
];

for (const [name, description, expected] of cases) {
    test(`edge: ${name}`, () => {
        const result = extractExperience({ description });
        assert.equal(result.overallMinYears, expected, JSON.stringify(result.statements));
    });
}

test('structured field (Naukri "2-5 Yrs") is used and is High confidence', () => {
    assert.deepEqual(
        { min: parseExperienceField('2-5 Yrs').minYears, max: parseExperienceField('2-5 Yrs').maxYears },
        { min: 2, max: 5 }
    );
    assert.equal(parseExperienceField('Not specified'), null);

    const result = extractExperience({ experience: '2-5 Yrs', description: 'Apex and LWC.' });
    assert.equal(result.overallMinYears, 2);
    assert.equal(result.confidence, 'High');
});

test('field never lowers a higher requirement in the description', () => {
    const result = extractExperience({ experience: '2-5 Yrs', description: 'Minimum 6 years of total experience.' });
    assert.equal(result.overallMinYears, 6);
});

test('range keeps the max for display', () => {
    const result = extractExperience({ description: '5–8 years of Salesforce experience.' });
    assert.equal(result.overallMaxYears, 8);
});
