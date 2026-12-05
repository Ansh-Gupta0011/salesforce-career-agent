/*
 * Splits a job description into sentence "units", each tagged with the
 * section it belongs to. Section context drives everything downstream:
 * a skill in "Preferred Qualifications" is preferred; a number in
 * "About Salesforce" is company history, not an experience requirement.
 */

export const SECTION = {
    REQUIRED: 'required',
    PREFERRED: 'preferred',
    RESPONSIBILITIES: 'responsibilities',
    ABOUT: 'about',
    OTHER: 'other'
};

const HEADING_RULES = [
    // Order matters: "Preferred Qualifications" must hit PREFERRED before REQUIRED.
    [SECTION.PREFERRED, /\b(preferred|nice[- ]to[- ]have|good[- ]to[- ]have|bonus|desired|desirable|added advantage|plus points?|optional)\b/i],
    [SECTION.ABOUT, /\b(about (us|the (company|team)|salesforce|[a-z]+$)|who we are|benefits|perks|equal (employment )?opportunit|accommodations?|our (culture|values|story|mission)|why join|life at|unleash your potential|company overview|disclaimer|posting statement|legal|privacy)\b/i],
    [SECTION.REQUIRED, /\b(requirements?|qualifications?|must[- ]haves?|what you(?:'|’)?ll bring|what you bring|what we(?:'|’)?re looking for|who you are|skills( required| needed)?|you have|minimum|basic|essential|eligibility|key skills|experience( required)?|technical (skills|expertise)|competenc(y|ies))\b/i],
    [SECTION.RESPONSIBILITIES, /\b(responsibilit(y|ies)|what you(?:'|’)?ll do|your role|the role|role description|job description|duties|day[- ]to[- ]day|your impact|key result areas?|in this role|you will)\b/i]
];

function headingSection(line) {
    const clean = line.replace(/[*#_]/g, '').trim();

    if (clean.length > 80 || /^[•\-*]/.test(line.trim())) {
        return null;
    }

    const words = clean.split(/\s+/).length;
    const looksLikeHeading = clean.endsWith(':') || (words <= 8 && !/[.!?]$/.test(clean));

    if (!looksLikeHeading) {
        return null;
    }

    for (const [section, pattern] of HEADING_RULES) {
        if (pattern.test(clean)) {
            return section;
        }
    }

    return null;
}

// Split on sentence ends that are followed by a capital, digit, bullet or bracket.
const SENTENCE_SPLIT = /(?<=[.!?])\s+(?=[A-Z0-9•(])/;

export function segment(description = '') {
    const units = [];
    let section = SECTION.OTHER;

    const lines = String(description)
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

    for (const line of lines) {
        const heading = headingSection(line);

        if (heading) {
            section = heading;
            // "Requirements: 3+ years Apex" — keep any content after the colon.
            const rest = line.includes(':') ? line.slice(line.indexOf(':') + 1).trim() : '';
            if (rest.length > 3) units.push({ text: rest, section });
            continue;
        }

        for (const sentence of line.split(SENTENCE_SPLIT)) {
            const text = sentence.replace(/^[•\-*]\s*/, '').trim();
            if (text) units.push({ text, section });
        }
    }

    return units;
}

export function normalizeForMatch(text = '') {
    return String(text).replace(/\s+/g, ' ').trim();
}
