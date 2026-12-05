import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

/*
 * Analysis runner against a SEPARATE test database (name must end in "-test").
 * Deterministic only (useLlm: false): tests must never call a real LLM provider.
 */

const TEST_URI = (process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/salesforce-career-agent-test')
    .replace(/-test$/, '-analysis-test');
process.env.MONGODB_URI ||= TEST_URI;

const { Candidate, Skill, Job, AgentExecution } = await import('../src/models/index.js');
const { runAnalysis } = await import('../src/services/analysis/analysisAgent.js');
const { ANALYZER_VERSION } = await import('../src/intelligence/analyzeJob.js');
const { baselineProfile, baselineSkills } = await import('../src/config/candidateBaseline.js');
const { syntheticJds } = await import('./fixtures/synthetic-dev-jds.js');

let available = true;

try {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 2000 });
    if (!mongoose.connection.name.endsWith('-test')) throw new Error('Refusing non-test database');
    await mongoose.connection.dropDatabase();
} catch (error) {
    if (/Refusing/.test(error.message)) throw error;
    available = false;
}

test.after(async () => {
    if (available) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const it = (name, fn) => test(name, { skip: !available && 'MongoDB not reachable' }, fn);

let candidate;

it('setup: candidate, skills and jobs', async () => {
    const { profileVersion, ...profile } = baselineProfile;
    candidate = await Candidate.create(profile);
    await Skill.insertMany(baselineSkills.map(([name, category, aliases]) => ({ candidate: candidate._id, name, category, aliases, normalizedName: name.toLowerCase() })));

    for (const jd of syntheticJds) {
        await Job.create({
            title: jd.title, company: 'Test Co', location: jd.location, jobUrl: `https://t.co/${jd.id}`,
            description: jd.description, experience: jd.experience, workMode: jd.workMode,
            descriptionComplete: jd.descriptionComplete ?? true, source: 'Test'
        });
    }
    assert.equal(await Job.countDocuments({ needsAnalysis: true }), syntheticJds.length);
});

it('dry run writes nothing', async () => {
    const summary = await runAnalysis({ dryRun: true, useLlm: false });
    assert.equal(summary.analyzed, syntheticJds.length);
    assert.equal(await Job.countDocuments({ recommendation: 'Pending' }), syntheticJds.length);
    assert.equal(await AgentExecution.countDocuments(), 0);
});

it('apply stores score, recommendation, evidence and clears needsAnalysis', async () => {
    const summary = await runAnalysis({ dryRun: false, useLlm: false });
    assert.equal(summary.failed, 0, summary.errors.join('\n'));

    const strong = await Job.findOne({ jobUrl: 'https://t.co/SYN-STRONG-JAIPUR' });
    assert.equal(strong.recommendation, 'Strong Match');
    assert.equal(strong.needsAnalysis, false);
    assert.equal(strong.analysis.analyzerVersion, ANALYZER_VERSION);
    assert.equal(strong.requiredExperience.overallMinYears, 1);
    assert.ok(strong.analysis.explanation);
    assert.ok(strong.skills.mandatory.includes('Apex'));
    assert.equal(strong.matchScore, strong.analysis.breakdown.skills + strong.analysis.breakdown.title
        + strong.analysis.breakdown.location + strong.analysis.breakdown.experience);

    const notSuitable = await Job.findOne({ jobUrl: 'https://t.co/SYN-NS-EXPERIENCE' });
    assert.equal(notSuitable.recommendation, 'Not Suitable');
    assert.match(notSuitable.analysis.hardRuleTriggered, /7\+/);

    assert.equal((await AgentExecution.findOne({ agent: 'analyzer' })).status, 'success');
});

it('second run has nothing to do', async () => {
    const summary = await runAnalysis({ dryRun: false, useLlm: false });
    assert.equal(summary.analyzed, 0);
});

it('profile change (more experience) re-scores all jobs automatically', async () => {
    const profile = await Candidate.findById(candidate._id);
    profile.totalExperienceYears = 4;
    await profile.save();
    assert.equal(profile.profileVersion, 2);

    const summary = await runAnalysis({ dryRun: false, useLlm: false });
    assert.equal(summary.analyzed, syntheticJds.length);

    const stretch = await Job.findOne({ jobUrl: 'https://t.co/SYN-STRETCH-BANGALORE' });
    assert.notEqual(stretch.recommendation, 'Stretch Role', '4-6 yr job is no longer a stretch for a 4-year profile');
    assert.equal(stretch.analysis.candidateProfileVersion, 2);
});
