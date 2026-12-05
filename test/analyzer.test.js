import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { analyzeJob } from '../src/intelligence/analyzeJob.js';
import { classifyRole, classifySeniority, isSalesforceRelevant } from '../src/intelligence/classify.js';
import { experienceBand } from '../src/intelligence/scoring.js';
import { candidateSkillIds, extractSkills } from '../src/intelligence/skills.js';
import { baselineProfile, baselineSkills } from '../src/config/candidateBaseline.js';
import { syntheticJds } from './fixtures/synthetic-dev-jds.js';

const skills = baselineSkills.map(([name, , aliases]) => ({ name, aliases }));
const context = { candidate: baselineProfile, skills };
const realJds = JSON.parse(fs.readFileSync(new URL('./fixtures/real-salesforce-jds.json', import.meta.url)));
const real = Object.fromEntries(realJds.map(jd => [jd.id, jd]));

// ---------- experience policy (spec table, candidate ≈ 2 years) ----------

test('experience band reproduces the spec policy for a 1.8-year candidate', () => {
    const band = years => experienceBand(years, 1.8).band;
    assert.equal(band(0), 'Strong');
    assert.equal(band(2), 'Strong');
    assert.equal(band(3), 'Possible');
    assert.equal(band(4), 'Stretch');
    assert.equal(band(5), 'Stretch');
    assert.equal(band(6), 'Not Suitable');
    assert.equal(band(null), 'Unverified');
});

test('experience band shifts when the profile is updated', () => {
    assert.equal(experienceBand(5, 4).band, 'Possible');
});

// ---------- classification ----------

test('role classification on real titles', () => {
    const cases = {
        JR357535: 'Salesforce Technical Consultant',
        JR358801: 'Salesforce Architect',
        JR326098: 'Salesforce Manager',
        JR353553: 'Salesforce Customer Success',
        JR342430: 'Non-Salesforce Role',   // Account Executive
        JR354838: 'Non-Salesforce Role',   // Python/Flask engineer at Salesforce (company name only)
        JR362536: 'Non-Salesforce Role'    // Accountant
    };

    for (const [id, expected] of Object.entries(cases)) {
        assert.equal(classifyRole(real[id].title, real[id].description), expected, `${id} ${real[id].title}`);
    }
});

test('employer name alone does not make a job Salesforce-relevant', () => {
    assert.equal(isSalesforceRelevant('Software Engineer', 'At Salesforce we build the #1 CRM. You will write Go services.'), false);
    assert.equal(isSalesforceRelevant('Software Engineer', 'Build Apex classes and LWC components on the Salesforce platform.'), true);
});

test('seniority: title first, experience as fallback; senior title alone is not disqualifying', () => {
    assert.equal(classifySeniority('Senior Salesforce Developer'), 'Senior');
    assert.equal(classifySeniority('Salesforce Developer', 1), 'Junior');
    assert.equal(classifySeniority('Salesforce Developer', 7), 'Senior');
    assert.equal(classifySeniority('Salesforce Developer'), 'Mid-Level');

    const result = analyzeJob(syntheticJds.find(jd => jd.id === 'SYN-STRETCH-BANGALORE'), context);
    assert.notEqual(result.recommendation, 'Not Suitable');
});

// ---------- skills ----------

test('skills: section-aware mandatory / preferred / optional', () => {
    const jd = syntheticJds.find(item => item.id === 'SYN-STRONG-JAIPUR');
    const result = extractSkills(jd.description, { title: jd.title });

    for (const id of ['apex', 'lwc', 'soql', 'javascript', 'apex_triggers', 'rest_api', 'flow', 'git']) {
        assert.ok(result.mandatory.includes(id), `${id} should be mandatory`);
    }
    assert.ok(result.preferred.includes('cert_pd1'));
    assert.ok(result.preferred.includes('experience_cloud') || result.optional.includes('experience_cloud'));
});

test('skills: inline "Key skills:" list is mandatory (found via dashboard review)', () => {
    const result = extractSkills('Key skills: Apex, LWC, SOQL, Triggers, REST API, JavaScript. Develop and deploy Salesforce customizations.');
    for (const id of ['apex', 'lwc', 'soql', 'apex_triggers', 'rest_api', 'javascript']) {
        assert.ok(result.mandatory.includes(id), `${id} should be mandatory`);
    }
    assert.ok(extractSkills('Tech stack: Apex and LWC.').mandatory.includes('apex'));
});

test('skills: "is a plus" makes a skill preferred', () => {
    const result = extractSkills('Requirements\n• Apex and LWC experience.\n• Experience with Copado is a plus.');
    assert.ok(result.mandatory.includes('apex'));
    assert.ok(result.preferred.includes('copado'));
});

test('skills: company intro mention does not count as a requirement', () => {
    const result = extractSkills('About Us\nWe are a Salesforce and MuleSoft partner.\nRequirements\n• 2+ years Java.');
    assert.ok(!result.mandatory.includes('mulesoft'));
    assert.ok(!result.mandatory.includes('salesforce_platform'));
});

test('skills: generic "flows" (cash flows, data flows) are not Salesforce Flow', () => {
    assert.ok(!extractSkills('Manage cash flows and data flows for finance.').mentioned.includes('flow'));
});

test('candidate skill mapping includes implied async Apex and never invents certifications', () => {
    const ids = candidateSkillIds(skills);
    for (const id of ['apex', 'lwc', 'soql', 'batch_apex', 'queueable_apex', 'future_methods', 'async_apex', 'rest_api', 'flow', 'git', 'deployments', 'data_migration']) {
        assert.ok(ids.has(id), `candidate should have ${id}`);
    }
    for (const id of ['cert_pd1', 'cert_pd2', 'marketing_cloud', 'mulesoft', 'java']) {
        assert.ok(!ids.has(id), `candidate must not be credited with ${id}`);
    }
});

// ---------- end-to-end recommendations ----------

for (const jd of syntheticJds) {
    test(`synthetic ${jd.id} -> ${jd.expected.recommendation}`, () => {
        const result = analyzeJob(jd, context);

        assert.equal(result.recommendation, jd.expected.recommendation, result.explanation);
        if (jd.expected.role) assert.equal(result.roleCategory, jd.expected.role);
        if ('overall' in jd.expected) assert.equal(result.experience.overallMinYears, jd.expected.overall);
    });
}

test('hard rule beats score: 7+ years job with perfect skills is Not Suitable', () => {
    const result = analyzeJob(syntheticJds.find(jd => jd.id === 'SYN-NS-EXPERIENCE'), context);
    assert.equal(result.recommendation, 'Not Suitable');
    assert.match(result.hardRuleTriggered, /7\+ years/);
    assert.ok(result.matchedMandatorySkills.includes('Apex'));
});

test('spec example JR361950 (2+ hands-on, 7+ overall) is Not Suitable, never Strong', () => {
    const result = analyzeJob(real.JR361950, context);
    assert.equal(result.experience.overallMinYears, 7);
    assert.equal(result.recommendation, 'Not Suitable');
});

test('real Senior Technical Consultant with 5 years is a Stretch Role (spec section 6)', () => {
    for (const id of ['JR357535', 'JR358505', 'JR360365']) {
        assert.equal(analyzeJob(real[id], context).recommendation, 'Stretch Role', id);
    }
});

test('no real Salesforce India posting is recommended as Strong/Possible for a 1.8-year profile', () => {
    // The current feed has no junior/mid developer roles; anything Strong here would be a bug.
    const good = realJds
        .map(jd => [jd.id, analyzeJob(jd, context).recommendation])
        .filter(([, rec]) => rec === 'Strong Match' || rec === 'Possible Match');
    assert.deepEqual(good, []);
});

test('every real posting with an architect/manager/director title is Not Suitable', () => {
    for (const jd of realJds.filter(item => /architect|manager|director/i.test(item.title))) {
        assert.equal(analyzeJob(jd, context).recommendation, 'Not Suitable', jd.title);
    }
});

test('score breakdown sums to the score and stays within limits', () => {
    for (const jd of [...realJds, ...syntheticJds]) {
        const { score, breakdown } = analyzeJob(jd, context);
        assert.equal(breakdown.skills + breakdown.title + breakdown.location + breakdown.experience, score);
        assert.ok(breakdown.skills <= 40 && breakdown.title <= 25 && breakdown.location <= 15 && breakdown.experience <= 20);
    }
});

test('output contract has explanation, evidence and missing skills', () => {
    const result = analyzeJob(syntheticJds[1], context);
    assert.ok(result.explanation.length > 20);
    assert.ok(result.experience.evidence.includes('3+ years'));
    assert.ok(Array.isArray(result.missingPreferredSkills));
    assert.ok(result.missingPreferredSkills.includes('Platform Developer II Certification'));
});
