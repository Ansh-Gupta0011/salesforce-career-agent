import { analyzeJob } from '../../intelligence/analyzeJob.js';
import { SKILL_CATALOG } from '../../intelligence/skills.js';
import { experienceBand } from '../../intelligence/scoring.js';

/*
 * Agent 6 — Career Improvement (deterministic, from real job data).
 *
 * 1. Relevant jobs: Salesforce development / technical-consulting roles
 *    (architect, manager and customer-success roles excluded).
 * 2. For each skill the candidate is missing: in how many relevant jobs is it
 *    required / preferred, weighted towards jobs the candidate can realistically
 *    get (Strong/Possible x3, Stretch x2, others x1).
 * 3. Impact: re-score every relevant job as if the candidate had that skill
 *    and count recommendation upgrades + average score gain. This is the
 *    honest answer to "what should I learn next?".
 * 4. Experience market: how much experience these roles ask for.
 */

const RANK = ['Not Suitable', 'Low Match', 'Stretch Role', 'Possible Match', 'Strong Match'];
const WEIGHT = { 'Strong Match': 3, 'Possible Match': 3, 'Stretch Role': 2, 'Low Match': 1, 'Not Suitable': 1 };
const RELEVANT_ROLES = new Set([
    'Salesforce Developer', 'Salesforce Engineer', 'LWC Developer',
    'Salesforce Technical Consultant', 'Salesforce Technical Lead', 'Salesforce Administrator'
]);
const MIN_JOBS = 5;

const catalogByName = Object.fromEntries(SKILL_CATALOG.map(entry => [entry.name, entry]));

export function learningLink(skillName) {
    const entry = catalogByName[skillName];
    const query = entry?.category === 'Certification' ? `${skillName} trailmix` : skillName;
    return `https://trailhead.salesforce.com/search?keywords=${encodeURIComponent(query)}`;
}

export function isRelevantJob(job) {
    return Boolean(job.analysis?.isSalesforceRelevant) && RELEVANT_ROLES.has(job.analysis?.roleCategory);
}

function experienceMarket(jobs, candidateYears) {
    const buckets = { 'Up to 2 years': 0, '3 years': 0, '4–5 years': 0, 'More than 5 years': 0, 'Not stated': 0 };

    for (const job of jobs) {
        const years = job.requiredExperience?.overallMinYears;
        if (years === null || years === undefined) buckets['Not stated']++;
        else if (years <= 2) buckets['Up to 2 years']++;
        else if (years <= 3) buckets['3 years']++;
        else if (years <= 5) buckets['4–5 years']++;
        else buckets['More than 5 years']++;
    }

    const reachable = jobs.filter(job => {
        const { band } = experienceBand(job.requiredExperience?.overallMinYears ?? null, candidateYears);
        return band !== 'Not Suitable';
    }).length;

    return { buckets, reachable, total: jobs.length };
}

/**
 * @param jobs     Job documents (lean) with analysis + description
 * @param context  { candidate, skills } as used by analyzeJob
 */
export function computeSkillGaps(jobs, context, { top = 15 } = {}) {
    const relevant = jobs.filter(job => job.isActive !== false && isRelevantJob(job));

    if (relevant.length < MIN_JOBS) {
        return {
            enoughData: false,
            relevantJobs: relevant.length,
            message: `Only ${relevant.length} Salesforce development job(s) found so far; at least ${MIN_JOBS} are needed for a useful skill-gap analysis.`,
            skills: [],
            experience: experienceMarket(relevant, context.candidate.totalExperienceYears)
        };
    }

    const stats = new Map();

    for (const job of relevant) {
        const weight = WEIGHT[job.recommendation] ?? 1;
        const add = (name, kind) => {
            const entry = stats.get(name) || { skill: name, requiredIn: 0, preferredIn: 0, weighted: 0, examples: [] };
            if (kind === 'required') entry.requiredIn++; else entry.preferredIn++;
            entry.weighted += weight * (kind === 'required' ? 2 : 1);
            if (entry.examples.length < 3) entry.examples.push({ id: String(job._id), title: job.title, company: job.company });
            stats.set(name, entry);
        };
        for (const name of job.analysis?.missingMandatorySkills || []) add(name, 'required');
        for (const name of job.analysis?.missingPreferredSkills || []) add(name, 'preferred');
    }

    // Baseline scores with the current profile (re-analyzed so the comparison is like-for-like).
    const baseline = new Map(relevant.map(job => [String(job._id), analyzeJob(job, context)]));

    const candidates = [...stats.values()].sort((a, b) => b.weighted - a.weighted).slice(0, top);

    for (const entry of candidates) {
        const boosted = { ...context, skills: [...context.skills, { name: entry.skill, aliases: [] }] };
        let upgrades = 0;
        let scoreGain = 0;
        const upgradedTo = {};

        for (const job of relevant) {
            const before = baseline.get(String(job._id));
            const after = analyzeJob(job, boosted);
            scoreGain += after.score - before.score;
            if (RANK.indexOf(after.recommendation) > RANK.indexOf(before.recommendation)) {
                upgrades++;
                upgradedTo[after.recommendation] = (upgradedTo[after.recommendation] || 0) + 1;
            }
        }

        entry.upgrades = upgrades;
        entry.upgradedTo = upgradedTo;
        entry.avgScoreGain = Math.round((scoreGain / relevant.length) * 10) / 10;
        entry.share = Math.round(((entry.requiredIn + entry.preferredIn) / relevant.length) * 100);
        entry.category = catalogByName[entry.skill]?.category || 'Other';
        entry.learnUrl = learningLink(entry.skill);
        entry.priority = Math.round(entry.upgrades * 10 + entry.weighted + entry.avgScoreGain * 5);
    }

    candidates.sort((a, b) => b.priority - a.priority || b.requiredIn - a.requiredIn);

    return {
        enoughData: true,
        relevantJobs: relevant.length,
        skills: candidates,
        experience: experienceMarket(relevant, context.candidate.totalExperienceYears)
    };
}
