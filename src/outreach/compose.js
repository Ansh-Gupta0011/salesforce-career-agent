import crypto from 'node:crypto';
import { SKILL_CATALOG } from '../intelligence/skills.js';
import { candidateSkillIds } from '../intelligence/skills.js';

/*
 * Application email composer + validator.
 *
 * Emails read like a person wrote them: short paragraphs, plain words, the way
 * a developer would describe their own work ("nearly 2 years", "LWC", "Apex").
 * Three wordings rotate (picked per job, so the same job always gets the same
 * one) so different HR teams don't all receive identical text.
 *
 * Every fact comes from the candidate profile or the job record. validateEmail()
 * re-checks the final text: every Salesforce/tech skill mentioned must be on
 * the profile, any experience figure must match the profile (allowing natural
 * rounding like "nearly 2 years" for 1.8), and no placeholders or spammy
 * phrases may remain.
 */

const SPAM_PATTERNS = /\b(urgent|guarantee[d]?|act now|click here|free money|limited time)\b|100%|!!!/i;
const MAX_BODY_CHARS = 1800;

// How developers actually refer to these skills in an email.
const FRIENDLY = {
    'Lightning Web Components': 'LWC',
    'REST API Integration': 'REST integrations',
    'Salesforce Flow': 'Flows',
    'Apex Triggers': 'triggers',
    'Aura Components': 'Aura',
    'Batch Apex': 'Batch Apex',
    'Queueable Apex': 'Queueable Apex',
    'Asynchronous Apex': 'async Apex'
};

const NOT_A_SKILL_TO_MENTION = /certification|salesforce platform/i;

/** 1.8 → "nearly 2 years", 2 → "2 years", 2.1 → "a little over 2 years", 2.5 → "2.5 years". */
export function yearsPhrase(years) {
    const value = Number(years);
    if (!Number.isFinite(value)) return null;
    const whole = Math.floor(value);
    const fraction = Math.round((value - whole) * 10) / 10;
    const unit = n => `${n} year${n === 1 ? '' : 's'}`;

    if (fraction === 0) return unit(whole);
    if (fraction >= 0.7) return `nearly ${unit(whole + 1)}`;
    if (fraction <= 0.2 && whole >= 1) return `a little over ${unit(whole)}`;
    return `${value} years`;
}

export function listPhrase(items) {
    if (items.length <= 1) return items[0] || '';
    return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function pickVariant(key, count) {
    const hash = crypto.createHash('sha1').update(String(key)).digest();
    return hash[0] % count;
}

function sourceContext(job) {
    const source = String(job.source || '');
    if (/linkedin post/i.test(source)) return { kind: 'post', where: 'your LinkedIn post' };
    if (/job post/i.test(source)) return { kind: 'post', where: 'your post' };
    if (/manual|demo|extension/i.test(source) || !source) return { kind: 'listing', where: null };
    return { kind: 'listing', where: source.replace(/ \(Gmail alert\)$/, '') };
}

export function profileProblems(candidate) {
    const problems = [];
    if (!candidate?.fullName?.trim()) problems.push('Add your full name on the Candidate Profile page');
    if (!candidate?.phone?.trim()) problems.push('Add your phone number on the Candidate Profile page');
    if (!Number.isFinite(Number(candidate?.totalExperienceYears))) problems.push('Add your total experience');
    return problems;
}

/**
 * @param job            { title, company, source, _id }
 * @param candidate      profile (fullName, phone, totalExperienceYears, currentRole, noticePeriodDays)
 * @param matchedSkills  the job's required/preferred skills the candidate HAS (display names)
 * @param profileSkills  candidate skill names, used when nothing matched
 * @param recruiterName  optional, e.g. from "Add HR email" — used in the greeting
 */
export function composeApplication({ job, candidate, matchedSkills = [], profileSkills = [], recruiterName = null }) {
    const role = candidate.currentRole || candidate.headline || 'Salesforce Developer';
    const years = yearsPhrase(candidate.totalExperienceYears);
    const firstName = String(candidate.fullName || '').trim().split(/\s+/)[0] || candidate.fullName;
    const recruiterFirst = String(recruiterName || '').trim().split(/\s+/)[0];
    const knownCompany = job.company && !/^unknown/i.test(job.company);
    const atCompany = knownCompany ? ` at ${job.company}` : '';
    const context = sourceContext(job);

    const pool = (matchedSkills.length ? matchedSkills : profileSkills)
        .filter(name => !NOT_A_SKILL_TO_MENTION.test(name))
        .map(name => FRIENDLY[name] || name);
    const skills = listPhrase([...new Set(pool)].slice(0, 3));

    const variant = pickVariant(`${job._id || ''}|${job.title}|${job.company}`, 3);
    const greeting = recruiterFirst ? `Hi ${recruiterFirst},` : 'Hello,';

    const opening = context.kind === 'post'
        ? [
            `I saw ${context.where} about the ${job.title} opening${atCompany} and wanted to reach out directly.`,
            `I came across ${context.where} about the ${job.title} role${atCompany}, and I'd like to be considered for it.`,
            `Your ${context.where.replace(/^your /, '')} about the ${job.title} position${atCompany} caught my eye, so I'm writing to apply.`
        ][variant]
        : [
            `I came across the ${job.title} opening${atCompany}${context.where ? ` on ${context.where}` : ''} and would love to be considered.`,
            `I'm writing about the ${job.title} role${atCompany}${context.where ? ` that I found on ${context.where}` : ''}.`,
            `I noticed you're hiring for a ${job.title}${atCompany}${context.where ? ` (via ${context.where})` : ''}, and I'd like to apply.`
        ][variant];

    const experience = skills
        ? [
            `I've been working as a ${role} for ${years} now, mostly hands-on with ${skills}.`,
            `I've spent ${years} working as a ${role}, and most of my day-to-day work is in ${skills}.`,
            `I'm a ${role} with ${years} of hands-on experience, mainly working with ${skills}.`
        ][variant]
        : `I've been working as a ${role} for ${years} now.`;

    const fit = [
        'From what you\'ve described, it looks like a good match for the work I do every day, and I\'d be glad to talk about it.',
        'The role lines up well with what I work on, and I\'d really like the chance to discuss it with you.',
        'I think I\'d be a good fit and would be happy to walk you through my work.'
    ][variant];

    const notice = Number.isFinite(candidate.noticePeriodDays)
        ? (candidate.noticePeriodDays === 0 ? ' I can join immediately.' : ` I can join within ${candidate.noticePeriodDays} days.`)
        : '';

    const closing = [
        `I've attached my CV for your reference.${notice} Happy to share anything else you need.`,
        `My CV is attached.${notice} Please let me know if a quick call would help.`,
        `I've attached my resume.${notice} Looking forward to hearing from you.`
    ][variant];

    const signOff = ['Thanks,', 'Best regards,', 'Thank you,'][variant];

    const subject = [
        `Application for ${job.title} – ${candidate.fullName}`,
        `${job.title} role – ${candidate.fullName}`,
        `Interested in the ${job.title} position – ${firstName}`
    ][variant];

    return {
        subject,
        text: [greeting, '', opening, '', `${experience} ${fit}`, '', closing, '', signOff, candidate.fullName, candidate.phone]
            .filter(line => line !== undefined && line !== null)
            .join('\n')
    };
}

export function composeFollowUp({ original, candidate, job, recruiterName = null }) {
    const recruiterFirst = String(recruiterName || '').trim().split(/\s+/)[0];
    const sentOn = new Date(original.sentAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' });
    return {
        subject: original.subject.startsWith('Re: ') ? original.subject : `Re: ${original.subject}`,
        text: [
            recruiterFirst ? `Hi ${recruiterFirst},` : 'Hello,',
            '',
            `Just following up on my application for the ${job.title} role${job.company && !/^unknown/i.test(job.company) ? ` at ${job.company}` : ''} that I sent on ${sentOn}.`,
            'I\'m still very interested, so please let me know if you need anything else from me.',
            '',
            'Thanks,',
            candidate.fullName,
            candidate.phone
        ].join('\n')
    };
}

/**
 * Experience figures in the email must match the profile. Natural rounding is
 * allowed: "nearly/almost 2 years" for 1.7–2.0, "a little over / over 2 years"
 * for 2.0–2.5, "about/around 2 years" within ±0.3.
 */
function experienceProblems(content, profileYears) {
    const pattern = /(nearly|almost|close to|a little over|over|more than|about|around)?\s*(\d+(?:\.\d+)?)\s*years?/gi;

    for (const match of content.matchAll(pattern)) {
        const qualifier = (match[1] || '').toLowerCase();
        const value = Number(match[2]);
        let ok;

        if (['nearly', 'almost', 'close to'].includes(qualifier)) ok = value >= profileYears && value - profileYears <= 0.3;
        else if (['a little over', 'over', 'more than'].includes(qualifier)) ok = profileYears >= value && profileYears - value <= 0.5;
        else if (['about', 'around'].includes(qualifier)) ok = Math.abs(value - profileYears) <= 0.3;
        else ok = Math.abs(value - profileYears) <= 0.05;

        if (!ok) return [`States "${match[0].trim()}" but the profile says ${profileYears} years`];
    }
    return [];
}

/**
 * @returns {{ passed: boolean, problems: string[], unsupportedClaims: string[] }}
 */
export function validateEmail({ subject, text }, { candidate, skills, job = null }) {
    const problems = [];
    const owned = candidateSkillIds(skills);

    // Only the candidate's claims are checked: naming the job ("Application
    // for Marketing Cloud Developer") or its URL is not a skill claim.
    const escape = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let content = `${subject}\n${text}`;
    for (const value of [job?.title, job?.company, job?.jobUrl].filter(Boolean)) {
        content = content.replace(new RegExp(escape(value), 'gi'), ' ');
    }

    const unsupportedClaims = SKILL_CATALOG
        .filter(entry => entry.category !== 'Other')
        .filter(entry => new RegExp(entry.pattern.source, 'i').test(content))
        .filter(entry => !owned.has(entry.id))
        // "Salesforce" appears in role/company names; only flag it if the candidate truly lacks it.
        .filter(entry => entry.id !== 'salesforce_platform' || !owned.has('salesforce_platform'))
        .map(entry => entry.name);

    if (unsupportedClaims.length) problems.push(`Mentions skills not on the profile: ${unsupportedClaims.join(', ')}`);

    problems.push(...experienceProblems(content, Number(candidate.totalExperienceYears)));

    const fullText = `${subject}\n${text}`;
    if (/[{}]|undefined|null|NaN/.test(fullText)) problems.push('Contains an unfilled template value');
    if (SPAM_PATTERNS.test(fullText)) problems.push('Contains spam-like wording');
    if (text.length > MAX_BODY_CHARS) problems.push(`Body longer than ${MAX_BODY_CHARS} characters`);
    if (subject.length > 180) problems.push('Subject too long');

    return { passed: problems.length === 0, problems, unsupportedClaims };
}
