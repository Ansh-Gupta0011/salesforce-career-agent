import { classifyRole, classifySeniority, DEVELOPMENT_CATEGORIES, isSalesforceRelevant } from './classify.js';
import { extractExperience } from './experience.js';
import { reconcile } from './reconcile.js';
import { names, scoreJob } from './scoring.js';
import { candidateSkillIds, extractSkills } from './skills.js';

/*
 * Agents 2–4: analyze one job against one candidate.
 * Pure function — no database or network access.
 *
 * Without `facts` it is fully deterministic (Phase 3 behaviour).
 * With `facts` (validated LLM output, Phase 4) the facts are verified and
 * merged by reconcile(); scoring and hard eligibility rules stay deterministic.
 */

export const ANALYZER_VERSION = '4.1.0';

const normalizeName = value => String(value).toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim();

/**
 * @param job        { title, description, location, additionalLocations, workMode, experience, descriptionComplete }
 * @param context    { candidate: { totalExperienceYears, preferredLocations, profileVersion }, skills: [{ name, aliases }] }
 * @param options    { facts }  validated LLM job facts (optional)
 */
export function analyzeJob(job, { candidate, skills }, { facts = null } = {}) {
    const title = job.title || '';
    const description = job.description || '';

    // ---- deterministic pass ----
    let experience = extractExperience({ description, experience: job.experience });
    const detRelevant = isSalesforceRelevant(title, description);
    const detRole = classifyRole(title, description);
    let roleCategory = detRole;
    let seniority = classifySeniority(title, experience.overallMinYears);
    let jobSkills = extractSkills(description, { title });

    // ---- optional verified LLM merge ----
    let merged = null;

    if (facts) {
        merged = reconcile({
            job,
            deterministic: { experience, jobSkills, roleCategory, seniority },
            facts
        });

        experience = merged.experience;
        jobSkills = merged.jobSkills;
        roleCategory = merged.roleCategory;
        seniority = merged.seniority;
    }

    const isRelevant = roleCategory === 'Non-Salesforce Role'
        ? false
        : detRelevant || roleCategory !== detRole;

    // Candidate skills: catalogue ids + any LLM "extra" skills the candidate lists by name.
    const candidateIds = candidateSkillIds(skills);
    const candidateNames = new Set(skills.flatMap(skill => [skill.name, ...(skill.aliases || [])]).map(normalizeName));
    for (const level of ['mandatory', 'preferred', 'optional']) {
        for (const id of jobSkills[level]) {
            if (id.startsWith('x:') && candidateNames.has(normalizeName(id.slice(2)))) candidateIds.add(id);
        }
    }

    const scoringJob = merged?.workMode && merged.workMode !== 'Unknown' && (!job.workMode || job.workMode === 'Unknown')
        ? { ...job, workMode: merged.workMode }
        : job;

    const result = scoreJob({
        job: scoringJob,
        roleCategory,
        seniority,
        isRelevant,
        experience,
        jobSkills,
        candidate,
        candidateIds,
        leadershipOverride: merged?.leadershipOverride
    });

    // ---- explanation ----
    const reasons = [];
    const candidateYears = candidate.totalExperienceYears;

    reasons.push(isRelevant ? 'Salesforce platform role' : 'Not a Salesforce platform role');
    reasons.push(`Role: ${roleCategory} (${seniority})`);

    if (experience.overallMinYears === null) {
        reasons.push('Experience requirement not stated (unverified)');
    } else {
        reasons.push(
            `Requires ${experience.overallMinYears}${experience.overallMaxYears ? `–${experience.overallMaxYears}` : '+'} years overall`
            + `${experience.salesforceMinYears !== null ? ` (${experience.salesforceMinYears}+ on Salesforce)` : ''}; you have ${candidateYears}`
        );
    }

    const mandatoryCount = jobSkills.mandatory.length;
    if (result.skills.matchedMandatory.length) {
        reasons.push(`Matches ${result.skills.matchedMandatory.length}/${mandatoryCount} required skills`);
    }
    if (result.skills.missingMandatory.length) {
        reasons.push(`Missing required: ${names(result.skills.missingMandatory).join(', ')}`);
    }
    reasons.push(result.location.reason);
    if (result.hardRule) reasons.push(`Hard rule: ${result.hardRule}`);
    for (const cap of result.caps || []) reasons.push(`Capped: ${cap}`);
    if (merged?.redFlags?.length) reasons.push(`Red flags: ${merged.redFlags.join('; ')}`);

    const explanation = result.hardRule
        ? `${result.recommendation}: ${result.hardRule}.`
        : `${result.recommendation} (score ${result.score}/100). ${reasons.slice(2).join('. ')}.`;

    return {
        analyzerVersion: ANALYZER_VERSION,
        candidateProfileVersion: candidate.profileVersion ?? 0,
        score: result.score,
        recommendation: result.recommendation,
        hardRuleTriggered: result.hardRule || null,
        roleCategory,
        seniority,
        isSalesforceRelevant: isRelevant,
        isDevelopmentRole: DEVELOPMENT_CATEGORIES.has(roleCategory),
        breakdown: result.breakdown,
        experience: {
            overallMinYears: experience.overallMinYears,
            overallMaxYears: experience.overallMaxYears,
            salesforceMinYears: experience.salesforceMinYears,
            confidence: experience.confidence,
            evidence: experience.evidence,
            statements: experience.statements,
            candidateYears,
            band: result.band
        },
        skills: {
            mandatory: names(jobSkills.mandatory),
            preferred: names(jobSkills.preferred),
            optional: names(jobSkills.optional),
            mentioned: names(jobSkills.mentioned),
            evidence: jobSkills.evidence
        },
        matchedMandatorySkills: names(result.skills.matchedMandatory),
        matchedPreferredSkills: names(result.skills.matchedPreferred),
        missingMandatorySkills: names(result.skills.missingMandatory),
        missingPreferredSkills: names(result.skills.missingPreferred),
        contactEmails: merged?.contactEmails || [],
        redFlags: merged?.redFlags || [],
        responsibilitiesSummary: merged?.responsibilitiesSummary || '',
        llm: merged?.llm || { used: false },
        reasons,
        explanation
    };
}
