import crypto from 'node:crypto';
import { extractContactEmails, isIndiaLocation } from '../../collectors/normalize.js';
import { isFreeMailDomain, registrableDomain } from '../contacts/domain.js';

/*
 * Reads a hiring post (LinkedIn or any page/text the user gives) and pulls out
 * what's needed to apply by email: role, company, location, HR emails.
 * Heuristic and conservative: anything it can't find is left empty for the
 * user to fill in; it never invents an email address.
 */

const ROLE = /((?:senior |sr\.? |junior |jr\.? |lead |associate |principal )?(?:salesforce|sfdc|lwc|apex)[\w ./&+-]{0,30}?(?:developer|engineer|consultant|administrator|admin|architect|lead|specialist))/i;
const GENERIC_ROLE = /(?:hiring|looking for|opening for|position|role|job title|designation|vacancy)\s*(?:of|for|:|-|–)?\s*(?:an?\s+)?([A-Z][A-Za-z ./&+-]{3,50}?)(?=\s*(?:\n|,|\||!|\.|\(|$| at | in | with | for | - | – ))/;
const COMPANY_LABEL = /(?:company|organisation|organization|client|employer)\s*(?:name)?\s*[:\-–]\s*([^\n,|•]{2,60})/i;
const COMPANY_AT = /\b(?:at|@)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})/;
const CITIES = ['Jaipur', 'Ajmer', 'Bengaluru', 'Bangalore', 'Hyderabad', 'Pune', 'Mumbai', 'Chennai', 'Delhi', 'Gurgaon', 'Gurugram', 'Noida', 'Kolkata', 'Ahmedabad', 'Kochi', 'Indore', 'Chandigarh', 'Coimbatore', 'Udaipur', 'Jodhpur', 'Lucknow', 'Nagpur', 'Mohali'];

const SOCIAL_HOSTS = /(^|\.)(linkedin|facebook|instagram|x|twitter|threads)\.com$/i;

export function isSocialUrl(url) {
    try {
        return SOCIAL_HOSTS.test(new URL(url).hostname);
    } catch {
        return false;
    }
}

export function isLinkedInUrl(url) {
    try {
        return /(^|\.)linkedin\.com$/i.test(new URL(url).hostname);
    } catch {
        return false;
    }
}

/** A stable job URL for the post: the link without tracking params, or a text fingerprint. */
export function postJobUrl(url, text) {
    try {
        const parsed = new URL(String(url).trim());
        parsed.hash = '';
        parsed.search = '';
        return parsed.toString().replace(/\/$/, '');
    } catch {
        return `urn:post:${crypto.createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16)}`;
    }
}

function titleCase(value) {
    return value.replace(/\b([a-z])/g, (_, char) => char.toUpperCase()).replace(/\bSfdc\b/, 'SFDC').replace(/\bLwc\b/, 'LWC');
}

function companyFromDomain(email) {
    const domain = email?.split('@')[1];
    if (!domain || isFreeMailDomain(domain)) return null;
    const name = registrableDomain(domain).split('.')[0];
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : null;
}

export function parsePost({ text = '', url = '' }) {
    const clean = String(text).replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
    const emails = extractContactEmails(clean);

    const roleMatch = clean.match(ROLE) || clean.match(GENERIC_ROLE);
    const title = roleMatch ? titleCase(roleMatch[1].trim().replace(/\s+/g, ' ')) : '';

    let company = clean.match(COMPANY_LABEL)?.[1]?.trim() || '';
    if (!company) {
        const at = clean.match(COMPANY_AT)?.[1]?.trim();
        if (at && !/^(Salesforce|LinkedIn|Gmail|Jaipur|Remote|Hyderabad|Bangalore|Bengaluru|Pune)$/i.test(at)) company = at;
    }
    if (!company) company = companyFromDomain(emails[0]) || '';

    const remote = /\bremote\b|work from home|\bwfh\b/i.test(clean);
    const city = CITIES.find(name => new RegExp(`\\b${name}\\b`, 'i').test(clean));
    const location = [city, remote ? 'Remote' : null].filter(Boolean).join(' / ') || (isIndiaLocation(clean) ? 'India' : '');

    const experience = clean.match(/(\d+(?:\.\d+)?\s*(?:\+|-|–|to)?\s*\d*\s*\+?\s*(?:years?|yrs?))/i)?.[1] || '';

    return {
        title,
        company,
        location,
        experience,
        emails,
        isLinkedIn: isLinkedInUrl(url),
        jobUrl: postJobUrl(url, clean),
        text: clean
    };
}
