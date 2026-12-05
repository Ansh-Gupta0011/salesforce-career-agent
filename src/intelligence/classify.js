/*
 * Role, relevance and seniority classification (deterministic, title-first).
 * Uses the description only for Salesforce relevance and to tell technical
 * consultants apart from functional/business roles.
 */

const TITLE_SF = /salesforce|\bsfdc\b|\bapex\b|\blwc\b|lightning|force\.com|vlocity|omnistudio|\bcpq\b|(marketing|commerce|service|sales|health|financial services|revenue|data|experience|communications|field service) cloud|\bfins\b|mulesoft/i;

// Platform signals that are NOT just the employer's name.
const PLATFORM_SIGNALS = [
    /\bapex\b/i, /\blwc\b|lightning web components?/i, /\bsoql\b/i, /visualforce/i, /\baura\b/i,
    /salesforce (platform|development|developer|implementation|delivery|ecosystem|technical|configuration|projects?|solutions?)/i,
    /(sales|service|marketing|commerce|health|experience|data|revenue|financial services|communications) cloud/i,
    /omnistudio|vlocity|\bcpq\b|flow builder|\bsfdx\b|force\.com/i
];

const BUSINESS_TITLE = /\b(account executive|account manager|sales (manager|director|representative|development)|business development|\bbdr\b|\bsdr\b|partner (sales|marketing)|marketing (manager|specialist|operations)|accountant|accounting|finance|financial planning|controller|collections|payroll|recruit|talent acquisition|people consultant|employee success|\bhr\b|legal|counsel|paralegal|procurement|treasury|tax|audit|sox|pricing|strategy|program manager|project manager|operations analyst|business analyst|analyst|specialist|coordinator|executive assistant|enablement|training|customer education|communications manager)\b/i;

export function salesforceSignals(description = '') {
    return PLATFORM_SIGNALS.filter(pattern => pattern.test(description)).length;
}

export function isSalesforceRelevant(title = '', description = '') {
    if (TITLE_SF.test(title)) return true;

    // Technical title + clear platform work in the description.
    const technicalTitle = /developer|engineer|consultant|admin|architect|programmer|technical/i.test(title);
    return technicalTitle && salesforceSignals(description) >= 2;
}

export function classifyRole(title = '', description = '') {
    const t = String(title).toLowerCase();
    const relevant = isSalesforceRelevant(title, description);

    if (/customer success|success (manager|architect|guide|partner)|\bcsm\b/.test(t)) {
        return relevant ? 'Salesforce Customer Success' : 'Non-Salesforce Role';
    }

    if (!relevant) {
        return 'Non-Salesforce Role';
    }

    if (/\b(director|vice president|\bvp\b|\brvp\b|head of|chief)\b/.test(t)) return 'Salesforce Manager';
    if (/\bmanager\b/.test(t) && !/account manager/.test(t)) return 'Salesforce Manager';
    if (/architect/.test(t)) return 'Salesforce Architect';
    if (BUSINESS_TITLE.test(t) && !/technical|developer|engineer/.test(t)) return 'Non-Salesforce Role';
    if (/\b(lead|principal|staff|lmts|pmts)\b/.test(t) && /developer|engineer|technical|consultant|lead/.test(t)) {
        return 'Salesforce Technical Lead';
    }
    if (/\badmin(istrator)?\b/.test(t)) return 'Salesforce Administrator';
    // Product support is not a development role, even with "Engineer" in the title.
    if (/\b(support|monitoring|helpdesk|help desk)\b/.test(t)) return 'Other';
    if (/\blwc\b|lightning web/.test(t)) return 'LWC Developer';
    if (/consultant|consulting/.test(t)) {
        return /technical|developer|engineer/.test(t) || salesforceSignals(description) >= 3
            ? 'Salesforce Technical Consultant'
            : 'Other';
    }
    if (/developer|programmer|\bdev\b/.test(t)) return 'Salesforce Developer';
    if (/engineer|engineering/.test(t)) return 'Salesforce Engineer';

    return 'Other';
}

export const DEVELOPMENT_CATEGORIES = new Set([
    'Salesforce Developer',
    'Salesforce Engineer',
    'LWC Developer',
    'Salesforce Technical Consultant',
    'Salesforce Technical Lead'
]);

export function classifySeniority(title = '', overallMinYears = null) {
    const t = String(title).toLowerCase();

    if (/\b(director|vice president|\bvp\b|\brvp\b|head of|chief)\b/.test(t)) return 'Director';
    if (/\bmanager\b/.test(t) && !/account manager/.test(t)) return 'Manager';
    if (/architect/.test(t)) return 'Architect';
    if (/\b(lead|principal|staff|lmts|pmts)\b/.test(t)) return 'Lead';
    if (/\b(senior|sr\.?|smts)\b/.test(t)) return 'Senior';
    if (/\b(intern|trainee|fresher|graduate|junior|jr\.?)\b/.test(t)) return 'Junior';
    if (/\bassociate\b/.test(t)) return 'Associate';

    // Title is neutral: infer from the experience requirement when known.
    if (overallMinYears !== null && overallMinYears !== undefined) {
        if (overallMinYears <= 1) return 'Junior';
        if (overallMinYears >= 6) return 'Senior';
    }

    return 'Mid-Level';
}
