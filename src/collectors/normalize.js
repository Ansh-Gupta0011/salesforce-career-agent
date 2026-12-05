import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import { z } from 'zod';
import { EMPLOYMENT_TYPES, WORK_MODES } from '../models/constants.js';

/*
 * Shared normalization helpers and the NormalizedJob contract
 * that every collector must produce.
 */

// ---------- text ----------

const BLOCK_TAGS = 'p, div, br, li, ul, ol, h1, h2, h3, h4, h5, h6, tr, section';

/**
 * HTML -> readable plain text. Keeps line breaks between blocks
 * (the experience parser relies on sentence/line boundaries) and
 * handles double-encoded HTML such as Greenhouse's `&lt;p&gt;`.
 */
export function htmlToText(html = '') {
    let source = String(html ?? '');

    if (/&lt;\/?[a-z]/i.test(source)) {
        source = cheerio.load(source, null, false).text();
    }

    const $ = cheerio.load(source, null, false);

    $('script, style, noscript').remove();
    $(BLOCK_TAGS).each((_, element) => {
        const isListItem = element.tagName === 'li';
        $(element).prepend(isListItem ? '\n• ' : '\n').append('\n');
    });

    return $.root()
        .text()
        .replace(/ /g, ' ')
        .replace(/[ \t\f\v]+/g, ' ')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .join('\n');
}

export function cleanInline(value = '') {
    return htmlToText(value).replace(/\s+/g, ' ').trim();
}

export function hashText(text = '') {
    return crypto.createHash('sha1').update(String(text)).digest('hex');
}

// ---------- classification helpers ----------

const INDIA_PATTERN = new RegExp(
    [
        'india', 'bengaluru', 'bangalore', 'hyderabad', 'pune', 'mumbai', 'chennai',
        'delhi', 'gurgaon', 'gurugram', 'noida', 'jaipur', 'ajmer', 'kolkata',
        'ahmedabad', 'kochi', 'indore', 'chandigarh', 'coimbatore', 'trivandrum',
        'thiruvananthapuram', 'nagpur', 'mohali', 'bhubaneswar', 'vadodara', 'udaipur',
        'jodhpur', 'lucknow', 'visakhapatnam', 'mysore', 'mysuru'
    ].join('|'),
    'i'
);

export function isIndiaLocation(value = '') {
    return INDIA_PATTERN.test(String(value));
}

const SALESFORCE_TITLE = /salesforce|\bsfdc\b|\bapex\b|\blwc\b|lightning web|force\.com|vlocity|omnistudio|\bcpq\b/i;
const SALESFORCE_SIGNALS = [
    /salesforce/i, /\bapex\b/i, /\blwc\b/i, /lightning web components?/i,
    /\bsoql\b/i, /visualforce/i, /\bsfdc\b/i, /omnistudio/i
];

export function isSalesforceRelated(title = '', description = '') {
    if (SALESFORCE_TITLE.test(title)) {
        return true;
    }

    return SALESFORCE_SIGNALS.filter(pattern => pattern.test(description)).length >= 2;
}

export function inferWorkMode({ explicit, title = '', location = '', description = '' } = {}) {
    const value = String(explicit || '').toLowerCase();

    if (value.includes('remote')) return 'Remote';
    if (value.includes('hybrid')) return 'Hybrid';
    if (value.includes('onsite') || value.includes('on-site') || value.includes('office')) return 'Onsite';

    const headline = `${title} ${location}`.toLowerCase();

    if (/\bhybrid\b/.test(headline)) return 'Hybrid';
    if (/\bremote\b|work from home|\bwfh\b/.test(headline)) return 'Remote';
    if (/\bon-?site\b|work from office|\bwfo\b/.test(headline)) return 'Onsite';

    const body = String(description).toLowerCase();

    if (/\bhybrid (work|model|role|mode)\b|\bthis is a hybrid\b/.test(body)) return 'Hybrid';
    if (/\b(fully|100%) remote\b|\bremote (role|position|opportunity)\b|work from home/.test(body)) return 'Remote';
    if (/\b(work from office|on-?site role|in-office)\b/.test(body)) return 'Onsite';

    return 'Unknown';
}

export function inferEmploymentType(value = '') {
    const text = String(value).toLowerCase();

    if (/intern/.test(text)) return 'Internship';
    if (/contract|freelance|consultant basis/.test(text)) return 'Contract';
    if (/temp/.test(text)) return 'Temporary';
    if (/part[\s_-]?time/.test(text)) return 'Part-time';
    if (/full[\s_-]?time|permanent|regular/.test(text)) return 'Full-time';

    return 'Unknown';
}

// ---------- contact emails ----------

const EMAIL_PATTERN = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const IGNORED_EMAIL = /no-?reply|donotreply|example\.(com|org)|\.(png|jpe?g|gif|svg|webp)$|sentry|wixpress|privacy@|accommodation|disability|legal@/i;

export function extractContactEmails(text = '') {
    const found = String(text).match(EMAIL_PATTERN) || [];

    return [...new Set(
        found
            .map(email => email.toLowerCase().replace(/\.+$/, ''))
            .filter(email => !IGNORED_EMAIL.test(email))
    )];
}

// ---------- the contract ----------

// In zod v4 a transformed field is required unless .optional() is applied last;
// missing values arrive as undefined and are converted to null in finalizeJob.
const optionalDate = z
    .any()
    .transform(value => {
        if (value === null || value === undefined || value === '') return null;
        const date = value instanceof Date ? value : new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    })
    .optional();

export const NormalizedJobSchema = z.object({
    title: z.string().trim().min(2).max(250),
    company: z.string().trim().min(1).max(200),
    location: z.string().trim().max(300).default('Not specified'),
    additionalLocations: z.array(z.string().trim()).default([]),
    jobUrl: z.string().trim().url(),
    description: z.string().default(''),
    descriptionComplete: z.boolean().default(true),
    source: z.string().trim().min(1),
    sourceJobId: z.string().trim().min(1).optional(),
    companyDomain: z.string().trim().toLowerCase().optional(),
    postedAt: optionalDate,
    applicationDeadline: optionalDate,
    workMode: z.enum(WORK_MODES).default('Unknown'),
    employmentType: z.enum(EMPLOYMENT_TYPES).default('Unknown'),
    experience: z.string().trim().default('Not specified'),
    salary: z.string().trim().default('Not disclosed'),
    salaryRange: z
        .object({
            minLpa: z.number().nonnegative().optional(),
            maxLpa: z.number().nonnegative().optional(),
            currency: z.string().default('INR')
        })
        .optional(),
    contactEmails: z.array(z.string().email()).default([])
});

/**
 * Validate a collector's output. Fills derived fields that every
 * source needs (contact emails, work mode) when the collector didn't.
 */
export function finalizeJob(candidate) {
    const parsed = NormalizedJobSchema.safeParse(candidate);

    if (!parsed.success) {
        return {
            ok: false,
            error: parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')
        };
    }

    const job = parsed.data;

    job.postedAt ??= null;
    job.applicationDeadline ??= null;

    if (!job.contactEmails.length) {
        job.contactEmails = extractContactEmails(job.description);
    }

    if (job.workMode === 'Unknown') {
        job.workMode = inferWorkMode(job);
    }

    return { ok: true, job };
}

export function lpaFromAnnualInr(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.round((number / 100000) * 10) / 10 : undefined;
}
