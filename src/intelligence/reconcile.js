import { salesforceSignals } from './classify.js';
import { restoreBoundaries } from './experience.js';
import { SKILL_CATALOG } from './skills.js';
import { segment } from './text.js';

/*
 * Deterministic validation of LLM output, then a conservative merge with
 * the deterministic analysis. Principles:
 *
 *  - Every LLM claim needs an evidence quote that really exists in the
 *    job description. Unverified claims are discarded.
 *  - Experience is never lowered below an explicit deterministic finding
 *    (spec: "never override an explicit requirement with an inferred lower one").
 *    A higher, verified LLM value is accepted (more conservative).
 *  - Role: a restrictive verdict (architect / manager / customer success /
 *    non-Salesforce) from either side wins, except that a title-based
 *    "Non-Salesforce" can only be overturned by verified core-skill evidence.
 *  - The LLM never decides eligibility; scoring and hard rules stay deterministic.
 */

const RESTRICTIVE_ROLES = new Set([
    'Salesforce Architect',
    'Salesforce Manager',
    'Salesforce Customer Success',
    'Non-Salesforce Role'
]);

const CORE_DEV_SKILLS = ['apex', 'lwc', 'soql', 'visualforce', 'aura', 'apex_triggers'];

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'];

export function normalizeText(text = '') {
    return String(text)
        .toLowerCase()
        .replace(/[‘’]/g, "'")
        .replace(/[–—]/g, '-')
        .replace(/[^a-z0-9+#.@'-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Is `quote` really in `description`?
 *  exact - normalized substring
 *  fuzzy - one sentence of the description contains >= 85% of the quote's
 *          words AND every number in the quote (tolerates small paraphrase,
 *          never invented numbers)
 */
export function verifyQuote(quote, description, units = null) {
    if (!quote || String(quote).trim().length < 6) {
        return { verified: false, mode: 'none' };
    }

    const normalizedQuote = normalizeText(quote);
    const normalizedDescription = normalizeText(restoreBoundaries(description));

    if (normalizedDescription.includes(normalizedQuote)) {
        return { verified: true, mode: 'exact' };
    }

    const words = normalizedQuote.split(' ').filter(word => word.length >= 3);
    const numbers = normalizedQuote.match(/\d+(\.\d+)?/g) || [];

    if (words.length < 3) {
        return { verified: false, mode: 'none' };
    }

    for (const unit of units || segment(restoreBoundaries(description))) {
        const sentence = normalizeText(unit.text);
        const sentenceWords = new Set(sentence.split(' '));
        const overlap = words.filter(word => sentenceWords.has(word)).length / words.length;
        const numbersPresent = numbers.every(number => new RegExp(`(^|[^0-9.])${number.replace('.', '\\.')}([^0-9]|$)`).test(sentence));

        if (overlap >= 0.85 && numbersPresent) {
            return { verified: true, mode: 'fuzzy' };
        }
    }

    return { verified: false, mode: 'none' };
}

function quoteMentionsYears(quote, years) {
    if (years === null || years === undefined) return false;

    const text = normalizeText(quote);
    const asNumber = new RegExp(`(^|[^0-9.])${String(years).replace('.', '\\.')}([^0-9]|$)`);
    const word = NUMBER_WORDS[years];

    return asNumber.test(text) || Boolean(word && new RegExp(`\\b${word}\\b`).test(text));
}

/** Map an LLM skill name onto catalogue ids (may be several, e.g. "Apex Triggers"). */
export function catalogIdsForName(name) {
    const exact = SKILL_CATALOG.filter(entry => entry.name.toLowerCase() === String(name).toLowerCase());
    if (exact.length) return exact.map(entry => entry.id);

    return SKILL_CATALOG.filter(entry => entry.pattern.test(name)).map(entry => entry.id);
}

const LEVEL_RANK = { mandatory: 4, preferred: 3, optional: 2, mentioned: 1 };

// ---------------- experience ----------------

export function reconcileExperience(deterministic, llmExperience, description, units) {
    const notes = [];
    const result = { ...deterministic, statements: [...deterministic.statements] };

    const llmMin = llmExperience?.overallMinYears ?? null;
    const evidence = llmExperience?.evidence;
    const evidenceCheck = verifyQuote(evidence, description, units);
    const llmUsable = llmMin !== null && evidenceCheck.verified && quoteMentionsYears(evidence, llmMin);

    let agreement;

    if (llmMin === null && deterministic.overallMinYears === null) {
        agreement = 'agree';
    } else if (llmMin !== null && !llmUsable) {
        agreement = 'llm_unverified';
        notes.push(`LLM experience (${llmMin}y) rejected: evidence not found in the posting`);
    } else if (llmMin === null) {
        agreement = 'det_only';
    } else if (deterministic.overallMinYears === null) {
        agreement = 'llm_only';
        Object.assign(result, {
            overallMinYears: llmMin,
            overallMaxYears: llmExperience.overallMaxYears ?? null,
            confidence: 'Medium',
            evidence
        });
        result.statements.push({ minYears: llmMin, maxYears: llmExperience.overallMaxYears ?? null, kind: 'overall', required: true, evidence, section: 'llm' });
        notes.push(`Experience requirement (${llmMin}y) found by LLM with verified quote`);
    } else if (llmMin === deterministic.overallMinYears) {
        agreement = 'agree';
        result.confidence = 'High';
    } else if (llmMin > deterministic.overallMinYears) {
        agreement = 'llm_higher';
        Object.assign(result, {
            overallMinYears: llmMin,
            overallMaxYears: llmExperience.overallMaxYears ?? null,
            confidence: 'Medium',
            evidence
        });
        result.statements.push({ minYears: llmMin, maxYears: llmExperience.overallMaxYears ?? null, kind: 'overall', required: true, evidence, section: 'llm' });
        notes.push(`LLM found a higher requirement (${llmMin}y vs ${deterministic.overallMinYears}y); using the higher, verified value`);
    } else {
        agreement = 'llm_lower';
        result.confidence = 'Medium';
        notes.push(`LLM suggested ${llmMin}y; kept the explicit ${deterministic.overallMinYears}y requirement`);
    }

    // Salesforce-specific years: same "never lower, verified only" rule.
    const llmSf = llmExperience?.salesforceMinYears ?? null;
    if (llmUsable && llmSf !== null && quoteMentionsYears(evidence, llmSf)
        && (deterministic.salesforceMinYears === null || llmSf > deterministic.salesforceMinYears)) {
        result.salesforceMinYears = llmSf;
    }

    return { experience: result, agreement, notes };
}

// ---------------- skills ----------------

export function reconcileSkills(deterministic, llmSkills, description, units) {
    const levels = new Map();
    for (const level of ['mandatory', 'preferred', 'optional', 'mentioned']) {
        for (const id of deterministic[level]) levels.set(id, level);
    }

    const extras = new Map();
    const rejected = [];
    let llmChanges = 0;

    for (const skill of llmSkills || []) {
        if (!verifyQuote(skill.evidence, description, units).verified) {
            rejected.push(skill.name);
            continue;
        }

        const ids = catalogIdsForName(skill.name);

        if (ids.length) {
            for (const id of ids) {
                if (levels.get(id) !== skill.level) llmChanges++;
                // Verified LLM reading of context wins over keyword heuristics.
                levels.set(id, skill.level);
            }
        } else if (skill.level !== 'mentioned') {
            const key = `x:${skill.name.trim()}`;
            const current = extras.get(key);
            if (!current || LEVEL_RANK[skill.level] > LEVEL_RANK[current]) extras.set(key, skill.level);
        }
    }

    const merged = { mandatory: [], preferred: [], optional: [], mentioned: [], evidence: deterministic.evidence };

    for (const [id, level] of levels) merged[level].push(id);
    for (const [id, level] of [...extras].slice(0, 15)) merged[level].push(id);

    return { skills: merged, rejected, llmChanges, extraSkills: [...extras.keys()].map(key => key.slice(2)) };
}

// ---------------- role / seniority / leadership ----------------

export function reconcileRole({ deterministicRole, deterministicSeniority, title, description, facts, mergedSkills }) {
    const notes = [];
    let roleCategory = deterministicRole;

    if (RESTRICTIVE_ROLES.has(deterministicRole)) {
        const coreMandatory = CORE_DEV_SKILLS.filter(id => mergedSkills.mandatory.includes(id)).length;

        if (deterministicRole === 'Non-Salesforce Role'
            && facts.isSalesforceDevelopmentRole
            && !RESTRICTIVE_ROLES.has(facts.roleCategory)
            && coreMandatory >= 2
            && salesforceSignals(description) >= 1) {
            roleCategory = facts.roleCategory;
            notes.push(`LLM identified Salesforce development work (verified core skills); role set to ${roleCategory}`);
        }
    } else if (RESTRICTIVE_ROLES.has(facts.roleCategory)) {
        roleCategory = facts.roleCategory;
        notes.push(`LLM classified the role as ${facts.roleCategory}; applying the more restrictive category`);
    } else if (deterministicRole === 'Other' && facts.roleCategory !== 'Other') {
        roleCategory = facts.roleCategory;
        notes.push(`Role refined by LLM: ${roleCategory}`);
    }

    // Seniority: title wins; LLM only fills a neutral title.
    const titleHasSeniority = /\b(senior|sr|junior|jr|lead|principal|staff|associate|intern|trainee|manager|director|architect|head|vp)\b/i.test(title);
    const seniority = !titleHasSeniority && deterministicSeniority === 'Mid-Level' && facts.seniority !== 'Unknown'
        ? facts.seniority
        : deterministicSeniority;

    return { roleCategory, seniority, notes };
}

/**
 * Merge verified LLM facts into the deterministic intermediate results.
 * Returns inputs for the (unchanged, deterministic) scoring engine.
 */
export function reconcile({ job, deterministic, facts }) {
    const description = job.description || '';
    const units = segment(restoreBoundaries(description));
    const notes = [];

    const exp = reconcileExperience(deterministic.experience, facts.experience, description, units);
    const skills = reconcileSkills(deterministic.jobSkills, facts.skills, description, units);
    const role = reconcileRole({
        deterministicRole: deterministic.roleCategory,
        deterministicSeniority: deterministic.seniority,
        title: job.title || '',
        description,
        facts,
        mergedSkills: skills.skills
    });

    notes.push(...exp.notes, ...role.notes);
    if (skills.rejected.length) notes.push(`Ignored ${skills.rejected.length} LLM skill claim(s) without verifiable evidence`);

    const peopleManagementVerified = facts.requiresPeopleManagement
        && verifyQuote(facts.peopleManagementEvidence, description, units).verified;
    if (peopleManagementVerified) notes.push('LLM found a verified people-management requirement');

    const contactEmails = (facts.contactEmails || [])
        .map(email => String(email).toLowerCase().trim())
        .filter(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && description.toLowerCase().includes(email));

    return {
        experience: exp.experience,
        jobSkills: skills.skills,
        roleCategory: role.roleCategory,
        seniority: role.seniority,
        leadershipOverride: peopleManagementVerified || undefined,
        contactEmails,
        extraSkills: skills.extraSkills,
        redFlags: facts.redFlags || [],
        responsibilitiesSummary: facts.responsibilitiesSummary || '',
        workMode: facts.workMode,
        llm: {
            used: true,
            experienceAgreement: exp.agreement,
            roleAgreement: facts.roleCategory === deterministic.roleCategory ? 'agree' : 'differ',
            skillChanges: skills.llmChanges,
            rejectedClaims: skills.rejected.length + (exp.agreement === 'llm_unverified' ? 1 : 0),
            notes
        }
    };
}
