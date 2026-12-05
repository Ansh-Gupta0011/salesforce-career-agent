import { DEVELOPMENT_CATEGORIES } from './classify.js';
import { SKILL_BY_ID } from './skills.js';

/*
 * Explainable scoring (max 100) + recommendation.
 *
 *   Skills      40   mandatory coverage 30 + preferred coverage 10
 *   Role/title  25   by role category
 *   Location    15   preferred city / remote / other India
 *   Experience  20   band relative to the candidate's experience
 *
 * Hard eligibility rules are applied FIRST and always win over the score.
 */

export const RECOMMENDATION_ORDER = ['Strong Match', 'Possible Match', 'Stretch Role', 'Low Match', 'Not Suitable'];

const worst = (...values) => values.reduce((a, b) => (RECOMMENDATION_ORDER.indexOf(a) >= RECOMMENDATION_ORDER.indexOf(b) ? a : b));

// ---------- experience band (spec policy, relative to candidate) ----------

/**
 * With a ~2-year candidate this reproduces the spec table:
 *   0–2 Strong alignment, 3 Possible, 4–5 Stretch, >5 Not Suitable.
 * It shifts automatically when the candidate's experience is updated.
 */
export function experienceBand(requiredYears, candidateYears) {
    if (requiredYears === null || requiredYears === undefined) {
        return { band: 'Unverified', points: 10 };
    }

    const base = Math.round(candidateYears);

    if (requiredYears <= base) return { band: 'Strong', points: 20 };
    if (requiredYears <= base + 1) return { band: 'Possible', points: 14 };
    if (requiredYears <= base + 3) return { band: 'Stretch', points: 7 };
    return { band: 'Not Suitable', points: 0 };
}

// ---------- components ----------

const ROLE_POINTS = {
    'Salesforce Developer': 25,
    'Salesforce Engineer': 25,
    'LWC Developer': 25,
    'Salesforce Technical Consultant': 18,
    'Salesforce Technical Lead': 12,
    'Salesforce Administrator': 10,
    Other: 5,
    'Salesforce Architect': 0,
    'Salesforce Manager': 0,
    'Salesforce Customer Success': 0,
    'Non-Salesforce Role': 0
};

export function skillScore(jobSkills, candidateIds) {
    const has = id => candidateIds.has(id);
    const mandatory = jobSkills.mandatory;
    const preferred = [...jobSkills.preferred, ...jobSkills.optional];

    const matchedMandatory = mandatory.filter(has);
    const matchedPreferred = preferred.filter(has);
    const missingMandatory = mandatory.filter(id => !has(id));
    const missingPreferred = preferred.filter(id => !has(id));

    let points;
    let basis;

    if (mandatory.length) {
        const mandatoryCoverage = matchedMandatory.length / mandatory.length;
        const preferredCoverage = preferred.length ? matchedPreferred.length / preferred.length : mandatoryCoverage;
        points = 30 * mandatoryCoverage + 10 * preferredCoverage;
        basis = 'mandatory';
    } else if (preferred.length || jobSkills.mentioned.length) {
        // No clear requirements (e.g. a snippet): partial credit from whatever is mentioned.
        const pool = [...preferred, ...jobSkills.mentioned];
        points = 24 * (pool.filter(has).length / pool.length);
        basis = 'mentioned';
    } else {
        points = 12;
        basis = 'none';
    }

    return {
        points: Math.round(points),
        basis,
        matchedMandatory,
        matchedPreferred,
        missingMandatory,
        missingPreferred,
        matchedMentioned: jobSkills.mentioned.filter(has)
    };
}

export function locationScore(job, candidate) {
    const preferences = (candidate.preferredLocations || []).map(value => value.toLowerCase());
    const wantsRemote = preferences.some(value => value.includes('remote'));
    const cities = preferences.filter(value => !value.includes('remote'));

    const places = [job.location, ...(job.additionalLocations || [])].join(' | ').toLowerCase();
    const inPreferredCity = cities.some(city => places.includes(city));
    const workMode = job.workMode || 'Unknown';
    const isRemote = workMode === 'Remote' || /\bremote\b|work from home/.test(places);
    const inIndia = /india|bengaluru|bangalore|hyderabad|pune|mumbai|chennai|delhi|gurgaon|gurugram|noida|jaipur|ajmer|kolkata|ahmedabad|kochi|indore|chandigarh/.test(places);

    if (inPreferredCity) return { points: 15, reason: 'Job is in a preferred city' };
    if (isRemote && wantsRemote) return { points: 15, reason: 'Remote role matches remote preference' };
    if (workMode === 'Hybrid' && inIndia) return { points: 8, reason: 'Hybrid role in another Indian city' };
    if (inIndia) return { points: 6, reason: 'On-site in another Indian city (relocation needed)' };
    if (/not specified/.test(places) || !places.trim()) return { points: 5, reason: 'Location not specified' };
    return { points: 0, reason: 'Outside India' };
}

// ---------- recommendation ----------

export function recommend({ score, roleCategory, seniority, isRelevant, experience, band, leadershipRequired, descriptionComplete }) {
    // 1. Hard eligibility rules (spec section 6).
    if (!isRelevant || roleCategory === 'Non-Salesforce Role') {
        return { recommendation: 'Not Suitable', hardRule: 'Not a Salesforce platform role' };
    }
    if (roleCategory === 'Salesforce Architect' || seniority === 'Architect') {
        return { recommendation: 'Not Suitable', hardRule: 'Architect roles are not suitable for the current profile' };
    }
    if (roleCategory === 'Salesforce Manager' || ['Manager', 'Director'].includes(seniority)) {
        return { recommendation: 'Not Suitable', hardRule: 'Manager / director role' };
    }
    if (roleCategory === 'Salesforce Customer Success') {
        return { recommendation: 'Not Suitable', hardRule: 'Customer Success role' };
    }
    if (leadershipRequired) {
        return { recommendation: 'Not Suitable', hardRule: 'Requires people-management experience' };
    }
    if (band === 'Not Suitable') {
        return {
            recommendation: 'Not Suitable',
            hardRule: `Requires ${experience.overallMinYears}+ years overall experience`
        };
    }

    // 2. Score-based recommendation.
    let fromScore = 'Low Match';
    if (score >= 70) fromScore = 'Strong Match';
    else if (score >= 50) fromScore = 'Possible Match';

    // 3. Caps that the score can never exceed.
    const caps = [];

    if (band === 'Possible') caps.push(['Possible Match', 'Experience requirement is one year above the profile']);
    if (band === 'Stretch') caps.push(['Stretch Role', `Requires ${experience.overallMinYears}+ years (stretch)`]);
    if (!DEVELOPMENT_CATEGORIES.has(roleCategory)) caps.push(['Possible Match', 'Not a development-focused role']);
    if (band === 'Unverified' && ['Senior', 'Lead'].includes(seniority)) {
        caps.push(['Stretch Role', `${seniority} title with unverified experience requirement`]);
    }
    if (band === 'Unverified' && !descriptionComplete) {
        caps.push(['Possible Match', 'Only a job snippet is available; experience unverified']);
    }

    let recommendation = fromScore;
    const appliedCaps = [];

    for (const [cap, reason] of caps) {
        // worst() keeps the lower of the two; a Low Match stays Low Match.
        const capped = worst(recommendation, cap);

        if (capped !== recommendation) {
            appliedCaps.push(reason);
            recommendation = capped;
        }
    }

    // Spec: roles needing 4–5 years "can be considered as Stretch Roles".
    // Stretch is a category, so a stretch-band job is not demoted to Low Match
    // merely for a modest score — only if the score is genuinely weak.
    if (band === 'Stretch' && recommendation === 'Low Match' && score >= 35) {
        recommendation = 'Stretch Role';
        appliedCaps.push(`Requires ${experience.overallMinYears}+ years (stretch)`);
    }

    return { recommendation, caps: appliedCaps };
}

export function scoreJob({ job, roleCategory, seniority, isRelevant, experience, jobSkills, candidate, candidateIds, leadershipOverride }) {
    const skills = skillScore(jobSkills, candidateIds);
    const location = locationScore(job, candidate);
    const { band, points: experiencePoints } = experienceBand(experience.overallMinYears, candidate.totalExperienceYears);
    const rolePoints = ROLE_POINTS[roleCategory] ?? 5;

    const score = Math.max(0, Math.min(100, skills.points + rolePoints + location.points + experiencePoints));

    // A verified LLM finding can add a people-management requirement, never remove one.
    const leadershipRequired = Boolean(leadershipOverride)
        || experience.statements.some(item => item.required && item.kind === 'leadership');

    const decision = recommend({
        score,
        roleCategory,
        seniority,
        isRelevant,
        experience,
        band,
        leadershipRequired,
        descriptionComplete: job.descriptionComplete !== false
    });

    return {
        score,
        breakdown: { skills: skills.points, title: rolePoints, location: location.points, experience: experiencePoints },
        band,
        skills,
        location,
        leadershipRequired,
        ...decision
    };
}

// Catalogue ids -> display names; LLM-only skills are stored as "x:<name>".
export const names = ids => ids.map(id => SKILL_BY_ID[id]?.name || String(id).replace(/^x:/, ''));
