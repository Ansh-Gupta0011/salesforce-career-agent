import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeJob } from '../src/intelligence/analyzeJob.js';
import { computeSkillGaps, isRelevantJob, learningLink } from '../src/services/career/skillGap.js';
import { baselineContext } from '../src/services/analysis/candidateContext.js';
import { toJobUpdate } from '../src/services/analysis/analysisAgent.js';

const context = baselineContext();

// Build stored-like job records the way the analyzer would save them.
function storedJob(id, { title = 'Salesforce Developer', location = 'Jaipur', description }) {
    const job = { _id: id, title, company: `Co ${id}`, location, description, isActive: true, descriptionComplete: true };
    const update = toJobUpdate(analyzeJob(job, context));
    return { ...job, ...update, analysis: update.analysis };
}

const pd1Jobs = Array.from({ length: 4 }, (_, i) => storedJob(`pd1-${i}`, {
    description: 'Requirements\n• 1-2 years of Salesforce development experience.\n• Strong Apex, LWC and SOQL.\n• Platform Developer I certification is mandatory.\n• Must have Experience Cloud knowledge.'
}));
const mcJobs = Array.from({ length: 2 }, (_, i) => storedJob(`mc-${i}`, {
    description: 'Requirements\n• 2+ years of Salesforce development.\n• Apex and LWC required.\n• Marketing Cloud experience is a plus.'
}));
const seniorJob = storedJob('senior', { description: 'Requirements\n• 8+ years of Salesforce development with Apex, LWC and CPQ.' });
const architect = storedJob('arch', { title: 'Salesforce Architect', description: 'Requirements\n• 2+ years. Must have CPQ and Data Cloud.' });

test('relevant jobs exclude architect / manager / non-Salesforce roles', () => {
    assert.equal(isRelevantJob(pd1Jobs[0]), true);
    assert.equal(isRelevantJob(architect), false);
});

test('not enough data -> clear message, no fake insights', () => {
    const result = computeSkillGaps(pd1Jobs.slice(0, 2), context);
    assert.equal(result.enoughData, false);
    assert.match(result.message, /at least 5/);
    assert.deepEqual(result.skills, []);
});

test('ranks the missing skill that unlocks the most jobs first', () => {
    const result = computeSkillGaps([...pd1Jobs, ...mcJobs, seniorJob, architect], context);
    assert.equal(result.enoughData, true);
    assert.equal(result.relevantJobs, 7, 'architect excluded');

    const names = result.skills.map(skill => skill.skill);
    assert.ok(names.includes('Platform Developer I Certification'));
    assert.ok(!names.includes('Data Cloud'), 'skills only from the excluded architect role are ignored');

    const pd1 = result.skills.find(skill => skill.skill === 'Platform Developer I Certification');
    assert.equal(pd1.requiredIn, 4);
    assert.ok(pd1.avgScoreGain > 0);
    assert.match(pd1.learnUrl, /^https:\/\/trailhead\.salesforce\.com\/search\?keywords=/);

    const marketing = result.skills.find(skill => skill.skill === 'Marketing Cloud');
    assert.equal(marketing.preferredIn, 2);
    assert.equal(marketing.requiredIn, 0);
    assert.ok(result.skills.indexOf(pd1) < result.skills.indexOf(marketing), 'required + more jobs ranks higher');
});

test('upgrade simulation is real: a skill that lifts Possible jobs to Strong is counted', () => {
    // On-site in Pune (not preferred) with several required skills the profile lacks -> Possible Match.
    const possible = Array.from({ length: 3 }, (_, i) => storedJob(`possible-${i}`, {
        location: 'Pune',
        description: 'Requirements\n• 1+ years of Salesforce development.\n• Must have Apex, LWC, Copado, Gearset, Heroku and Java.'
    }));
    assert.equal(possible[0].recommendation, 'Possible Match', 'fixture precondition');

    const withCopado = analyzeJob(possible[0], { ...context, skills: [...context.skills, { name: 'Copado', aliases: [] }] });
    assert.equal(withCopado.recommendation, 'Strong Match', 'fixture precondition: Copado alone upgrades it');

    const result = computeSkillGaps([...possible, ...pd1Jobs], context);
    const copado = result.skills.find(skill => skill.skill === 'Copado');
    assert.equal(copado.upgrades, 3);
    assert.deepEqual({ ...copado.upgradedTo }, { 'Strong Match': 3 });

    // Already-Strong jobs gain score but are never counted as upgrades.
    const pd1 = result.skills.find(skill => skill.skill === 'Platform Developer I Certification');
    assert.equal(pd1.upgrades, 0);
    assert.ok(pd1.avgScoreGain > 0);
});

test('experience market buckets and reachable count', () => {
    const result = computeSkillGaps([...pd1Jobs, ...mcJobs, seniorJob], context);
    assert.equal(result.experience.buckets['Up to 2 years'], 6);
    assert.equal(result.experience.buckets['More than 5 years'], 1);
    assert.equal(result.experience.reachable, 6);
    assert.equal(result.experience.total, 7);
});

test('learning link uses a search, never an invented course URL', () => {
    assert.equal(learningLink('Apex Testing'), 'https://trailhead.salesforce.com/search?keywords=Apex%20Testing');
    assert.match(learningLink('Platform Developer I Certification'), /trailmix/);
});
