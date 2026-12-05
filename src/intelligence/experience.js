import { SECTION, segment } from './text.js';

/*
 * Experience requirement extraction (deterministic).
 *
 * 1. Find every "N years" statement, with ranges (3-5, 5–8, 3 to 8+), plus
 *    signs, decimals, number words and "minimum/at least" prefixes.
 * 2. Reject numbers that aren't experience requirements (company history,
 *    "3x/year", "5-year plan", "years ago", About sections).
 * 3. Classify each statement: overall / salesforce / cloud_specific /
 *    development / client_facing / leadership / other; required vs preferred.
 * 4. Overall minimum = the HIGHEST required minimum. A specific requirement
 *    implies at least that much total experience ("6 years on Salesforce"
 *    cannot be met with 4 years total), so this never lowers an explicit
 *    requirement. Preferred statements never raise it.
 * 5. Nothing reliable found -> overallMinYears null, confidence "Unverified".
 */

const NUMBER_WORDS = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
    nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, twenty: 20
};

// Digits only need "not preceded by another digit/decimal point", NOT a word
// boundary: text squashed by HTML stripping ("Communications Cloud7+ years")
// must still parse. Number words do need word boundaries.
// "(?<!\d)(?<!\d\.)": reject "15" inside "2015" and the "5" of "1.5", but accept
// "equivalent.5+ years" where a sentence-ending period was glued to the number.
const NUM = `((?<!\\d)(?<!\\d\\.)\\d{1,2}(?:\\.\\d+)?|\\b(?:${Object.keys(NUMBER_WORDS).join('|')})\\b)`;

const YEARS_PATTERN = new RegExp(
    `(?:\\b(minimum|min\\.?|at\\s*least|atleast|more than|over)\\s+(?:of\\s+)?)?`
    + `${NUM}\\s*(\\+)?\\s*(?:(?:-|–|—|to)\\s*${NUM}\\s*(\\+)?\\s*)?`
    + `(?:\\(\\s*\\d+\\s*\\)\\s*)?(?:years?|yrs?)`,
    'gi'
);

// Checked case-SENSITIVELY after the match: "yearly"/"years-long" are not
// requirements, but "5-7 yearsEfficiently" (squashed text) is.
const CONTINUES_WORD = /^[a-z-]/;

const EXPERIENCE_CUE = /experien|\bexp\b|hands[- ]on|track record|background|tenure|\bworked\b|\bworking\b|expertise|proficien|developing|delivery|implement|\bin (a |an )?(similar|related|relevant)|\bas an? \w+/i;
const HISTORY_CUE = /\b(founded|anniversary|celebrat|our history|been in business|for (over|more than|nearly|almost) \d+ years|over the (past|last|next)|in the (past|last|next)|years? ago|years? old|of (innovation|history|growth|existence|trust|excellence|success)|per year|a year|each year|every year|fiscal)\b/i;
const PREFERRED_BEFORE = /\b(prefer(red|ably)?|nice[- ]to[- ]have|good[- ]to[- ]have|bonus|desir(ed|able)|ideally|optional|advantage(ous)?|plus)\b/i;
const PREFERRED_AFTER = /^[^.;]*?\b(is|are|would be|will be)\s+(an?\s+)?(plus|advantage|bonus|preferred)\b/i;

const KIND_RULES = [
    ['leadership', /people (management|manager|leader)|managing (a |the )?(teams?|people|managers)|manag(e|ed|ing) high-performing|direct reports|team management|leading (large|multi-level) organi|leadership experience/i],
    ['client_facing', /client[- ]facing|customer[- ]facing|consulting (or|and) system implementation|client-facing consulting/i],
    ['cloud_specific', /\b(marketing|commerce|service|sales|health|financial|revenue|data|experience|communications|field service|life sciences|education|nonprofit) cloud|mulesoft|omnistudio|vlocity|\bcpq\b|pardot|tableau|\bslack\b/i],
    ['salesforce', /salesforce|\bsfdc\b|force\.com/i],
    ['development', /develop|engineering|software|programming|coding|technology solutions|lead developer/i],
    ['overall', /\b(total|overall|professional|industry|work|relevant)\b|\bIT (experience|industry)\b|years of experience\b/i]
];

function toNumber(value) {
    if (value === undefined || value === null) return null;
    const lower = String(value).toLowerCase();
    return NUMBER_WORDS[lower] ?? Number(lower);
}

function classifyKind(window) {
    for (const [kind, pattern] of KIND_RULES) {
        if (pattern.test(window)) return kind;
    }
    return 'other';
}

/** Extract every experience statement from one sentence unit. */
export function statementsFromUnit(unit) {
    const text = unit.text;
    const statements = [];

    if (unit.section === SECTION.ABOUT) {
        return statements;
    }

    const matches = [...text.matchAll(YEARS_PATTERN)];
    let previousEnd = 0;

    for (const [index, match] of matches.entries()) {
        const [raw, qualifier, minRaw, plusMin, maxRaw, plusMax] = match;
        const start = match.index;
        const end = start + raw.length;
        const minYears = toNumber(minRaw);
        const maxYears = toNumber(maxRaw);

        if (CONTINUES_WORD.test(text.slice(end))) {
            previousEnd = end;
            continue;
        }

        // Context is bounded by the neighbouring statements so one number's
        // words ("on the Salesforce platform") never leak into another's.
        const before = text.slice(previousEnd, start);
        const afterFull = text.slice(end, matches[index + 1]?.index ?? text.length);
        // The clause this number governs: up to the next separator or next number.
        const clause = afterFull.split(/[;.]|,\s+(?:and|with|including)\s|\s+and\s+(?=(?:with\s+)?(?:latest\s+)?\d)|\s+—\s+/)[0].slice(0, 160);
        const window = `${before.slice(-60)} ${raw} ${clause}`;

        previousEnd = end;

        if (!Number.isFinite(minYears) || minYears > 40) continue;
        if (maxYears !== null && (!Number.isFinite(maxYears) || maxYears < minYears)) continue;
        const historyWindow = `${before.slice(-40)} ${raw} ${clause.slice(0, 40)}`.replace(/\s+/g, ' ');
        if (HISTORY_CUE.test(historyWindow)) continue;

        // A range ("1–3 years", "10 to 14+ years") or "N years in/as/of <field>"
        // is a requirement even when headings were lost in squashed text.
        const hasCue = EXPERIENCE_CUE.test(window)
            || Boolean(plusMin)
            || Boolean(plusMax)
            || Boolean(qualifier)
            || maxYears !== null
            || /^\s*(in|as|of|on|with|working|doing|building|leading|across)\b/i.test(afterFull)
            || unit.section === SECTION.REQUIRED
            || unit.section === SECTION.PREFERRED;

        if (!hasCue) continue;

        const preferred = unit.section === SECTION.PREFERRED
            || PREFERRED_BEFORE.test(before.slice(-50))
            || PREFERRED_AFTER.test(afterFull);

        statements.push({
            minYears,
            maxYears,
            kind: classifyKind(window),
            required: !preferred,
            evidence: text.length > 260 ? `${text.slice(0, 257)}…` : text,
            section: unit.section
        });
    }

    return statements;
}

/** Parse a structured experience field such as "2-5 Yrs" (Naukri) or "3+ years". */
export function parseExperienceField(value) {
    if (!value || /^(not specified|not disclosed|n\/a|na|-)$/i.test(String(value).trim())) {
        return null;
    }

    const match = [...String(value).matchAll(YEARS_PATTERN)][0];
    if (!match) return null;

    // Group 1 is the optional "minimum/at least" qualifier; numbers are groups 2 and 4.
    const minYears = toNumber(match[2]);
    const maxYears = toNumber(match[4]);

    return Number.isFinite(minYears)
        ? { minYears, maxYears, kind: 'overall', required: true, evidence: `Experience field: ${value}`, section: 'field' }
        : null;
}

/*
 * Text produced by naive HTML stripping glues list items together:
 * "strongly preferred3-5 yrs experience", "Communications Cloud7+ years".
 * Restore the lost boundary so a previous bullet's words ("preferred")
 * don't bleed into the next requirement.
 */
const GLUED_REQUIREMENT = /([A-Za-z)\]])(?=\d{1,2}(?:\.\d+)?\s*\+?\s*(?:(?:-|–|—|to)\s*\d{1,2}\s*\+?\s*)?(?:[Yy]ears?|[Yy]rs?|YEARS?)(?![a-z]))/g;

export function restoreBoundaries(text = '') {
    return String(text).replace(GLUED_REQUIREMENT, '$1.\n');
}

export function extractExperience({ description = '', experience = '' } = {}) {
    const statements = [];
    description = restoreBoundaries(description);

    const field = parseExperienceField(experience);
    if (field) statements.push(field);

    for (const unit of segment(description)) {
        statements.push(...statementsFromUnit(unit));
    }

    const required = statements.filter(statement => statement.required);
    const preferred = statements.filter(statement => !statement.required);

    if (!required.length) {
        return {
            overallMinYears: null,
            overallMaxYears: null,
            salesforceMinYears: null,
            confidence: 'Unverified',
            evidence: preferred.length
                ? `Only preferred experience stated: ${preferred[0].evidence}`
                : 'No experience requirement found in the description',
            statements
        };
    }

    const governing = required.reduce((best, item) => (item.minYears > best.minYears ? item : best));

    const salesforceStatements = required.filter(item => item.kind === 'salesforce' || item.kind === 'cloud_specific');
    const salesforceMinYears = salesforceStatements.length
        ? Math.max(...salesforceStatements.map(item => item.minYears))
        : null;

    const explicitOverall = required.some(item => item.kind === 'overall' || item.section === 'field');
    const confidence = explicitOverall || required.length === 1 ? 'High' : 'Medium';

    return {
        overallMinYears: governing.minYears,
        overallMaxYears: governing.maxYears,
        salesforceMinYears,
        confidence,
        evidence: governing.evidence,
        statements
    };
}
