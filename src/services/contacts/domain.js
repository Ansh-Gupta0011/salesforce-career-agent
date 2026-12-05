/*
 * Works out a company's own email domain, never a job board's.
 */

const JOB_BOARD_HOSTS = /(^|\.)(linkedin|naukri|indeed|adzuna|jooble|glassdoor|foundit|monsterindia|monster|instahyre|wellfound|angel|shine|timesjobs|cutshort|hirist|iimjobs|apna|greenhouse|lever|myworkdayjobs|workday|smartrecruiters|ashbyhq|workable|icims|taleo|successfactors|zohorecruit|freshteam|keka|darwinbox|google|bit|example)\.[a-z.]+$/i;

const FREE_MAIL = /(^|\.)(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|rediffmail|icloud|proton|protonmail|zoho)\.[a-z.]+$/i;

export function isJobBoardHost(host = '') {
    return JOB_BOARD_HOSTS.test(host);
}

export function isFreeMailDomain(domain = '') {
    return FREE_MAIL.test(domain);
}

export function registrableDomain(host = '') {
    const parts = String(host).toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
    if (parts.length <= 2) return parts.join('.');
    // co.in, co.uk, com.au style second-level suffixes
    const secondLevel = ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu'];
    return secondLevel.includes(parts.at(-2)) ? parts.slice(-3).join('.') : parts.slice(-2).join('.');
}

export function companyDomainFor(job) {
    if (job.companyDomain) return registrableDomain(job.companyDomain);

    // An email in the posting is the strongest signal.
    for (const email of job.contactEmails || []) {
        const domain = email.split('@')[1];
        if (domain && !isFreeMailDomain(domain)) return registrableDomain(domain);
    }

    try {
        const host = new URL(job.jobUrl).hostname;
        if (!isJobBoardHost(host)) return registrableDomain(host);
    } catch {
        // invalid URL: fall through
    }

    return null;
}
