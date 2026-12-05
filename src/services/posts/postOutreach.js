import * as cheerio from 'cheerio';
import { z } from 'zod';
import { analyzeJob } from '../../intelligence/analyzeJob.js';
import { HRContact, Job, Outreach } from '../../models/index.js';
import { registrableDomain } from '../contacts/domain.js';
import { toJobUpdate } from '../analysis/analysisAgent.js';
import { loadCandidateContext } from '../analysis/candidateContext.js';
import { runOutreach } from '../outreach/outreachAgent.js';
import { isSocialUrl, parsePost } from './postParser.js';

/*
 * "Apply from a hiring post": link + post text -> job + HR contact + Gmail draft.
 *
 *   preview(input)  parse + score, write nothing
 *   draft(input)    save the job and contact, then create ONE Gmail draft
 *                   (runOutreach with onlyJobId: always a draft, all other
 *                   safety rules apply). Sending is a separate, explicit step.
 *
 * Social sites (LinkedIn, X, Facebook…) are never fetched by the server: the
 * text comes from the Chrome extension (the page the user is viewing) or a paste.
 */

const fail = (status, message) => Object.assign(new Error(message), { status });

export const PostInputSchema = z.object({
    url: z.string().trim().max(2000).optional().default(''),
    text: z.string().max(20000).optional().default(''),
    title: z.string().trim().max(120).optional(),
    company: z.string().trim().max(120).optional(),
    location: z.string().trim().max(120).optional(),
    email: z.string().trim().toLowerCase().max(200).optional(),
    recruiterName: z.string().trim().max(120).optional()
}).strict();

export function parseInput(body) {
    const parsed = PostInputSchema.safeParse(body ?? {});
    if (!parsed.success) throw fail(400, parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
    return parsed.data;
}

async function fetchPageText(url, http) {
    if (isSocialUrl(url)) {
        throw fail(422, 'The link alone isn\'t enough for LinkedIn (it needs your login, so the agent can\'t open it). Copy the post\'s text and paste it into the "Post text" box, or open the post and use "Email HR from this post" in the Chrome extension.');
    }
    let html;
    try {
        html = await http.get(url, { headers: { Accept: 'text/html' }, responseType: 'text', timeout: 15000 });
    } catch (error) {
        throw fail(422, `Couldn't open that link (${error.message}). Paste the post text instead.`);
    }
    const $ = cheerio.load(typeof html === 'string' ? html : '');
    $('script, style, noscript, nav, footer, header').remove();
    const mailtos = $('a[href^="mailto:"]').toArray().map(a => String($(a).attr('href')).slice(7).split('?')[0]);
    return `${($('main').text() || $('body').text()).replace(/\s+/g, ' ').trim().slice(0, 15000)}\n${mailtos.join(' ')}`;
}

async function resolveText(input, http) {
    if (input.text && input.text.trim().length >= 20) return input.text;
    if (!input.url) throw fail(400, 'Paste the post text or a link to it');
    return fetchPageText(input.url, http);
}

function buildJob(input, parsed) {
    return {
        title: input.title || parsed.title || 'Salesforce role (from a post)',
        company: input.company || parsed.company || 'Unknown company',
        location: input.location || parsed.location || 'Not specified',
        jobUrl: parsed.jobUrl,
        description: parsed.text,
        descriptionComplete: true,
        experience: parsed.experience || 'Not specified',
        source: parsed.isLinkedIn ? 'LinkedIn post' : 'Job post'
    };
}

export async function previewPost(input, { http } = {}) {
    const text = await resolveText(input, http);
    const parsed = parsePost({ text, url: input.url });
    const context = await loadCandidateContext();
    const job = buildJob(input, parsed);
    const analysis = analyzeJob(job, context);

    const existingJob = await Job.findOne({ jobUrl: job.jobUrl }).select('_id').lean();
    const existingEmail = existingJob
        ? await Outreach.findOne({ job: existingJob._id, type: 'initial', status: { $ne: 'cancelled' } }).select('status toEmail').lean()
        : null;

    const warnings = [];
    if (!parsed.emails.length) warnings.push('No email address in this post. Add the HR email yourself, or apply through the link in the post.');
    if (parsed.emails.length > 1) warnings.push('Several emails found. Pick the recruiter\'s (comments can contain other people\'s emails).');
    if (analysis.recommendation === 'Not Suitable') warnings.push(`Scored Not Suitable: ${analysis.hardRuleTriggered || 'see the job details'}.`);
    if (existingEmail) warnings.push(`You already have an email for this post (${existingEmail.status}, to ${existingEmail.toEmail}).`);

    return {
        title: job.title,
        company: job.company,
        location: job.location,
        experience: analysis.experience.overallMinYears === null ? 'Not stated' : `${analysis.experience.overallMinYears}+ years`,
        emails: parsed.emails,
        email: input.email || parsed.emails[0] || '',
        recommendation: analysis.recommendation,
        score: analysis.score,
        matchedSkills: analysis.matchedMandatorySkills,
        missingSkills: analysis.missingMandatorySkills,
        source: job.source,
        jobUrl: job.jobUrl,
        warnings
    };
}

/**
 * @returns {{ jobId, outreachId?, status: 'drafted'|'exists'|'blocked'|'skipped', message, to? }}
 */
export async function draftFromPost(input, { http, gmail, gmailStatus, env, resolver, now = new Date(), sleep } = {}) {
    if (!input.email || !/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]{2,}$/.test(input.email)) {
        throw fail(400, 'Choose or type the HR email address to write to');
    }

    const text = await resolveText(input, http);
    const parsed = parsePost({ text, url: input.url });
    const context = await loadCandidateContext();
    const jobData = buildJob(input, parsed);

    const blocked = await HRContact.findOne({ email: input.email, doNotContact: true }).lean();
    if (blocked) throw fail(409, `${input.email} bounced or was blocked earlier; it won't be used`);

    const analysis = analyzeJob(jobData, context);
    const job = await Job.findOneAndUpdate(
        { jobUrl: jobData.jobUrl },
        {
            $set: {
                ...jobData,
                ...toJobUpdate(analysis, now),
                contactEmails: [input.email],
                contactResolution: { status: 'found', email: input.email, tier: 'job_description', tried: ['post'], checkedAt: now },
                isActive: true,
                lastSeenAt: now
            },
            $setOnInsert: { firstSeenAt: now }
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    // An address printed in the post counts like one in a job description; one the user typed is "manual".
    const inPost = parsed.emails.includes(input.email);
    await HRContact.findOneAndUpdate(
        { email: input.email },
        {
            $set: { companyName: job.company, ...(input.recruiterName ? { name: input.recruiterName } : {}) },
            $setOnInsert: {
                email: input.email,
                domain: registrableDomain(input.email.split('@')[1]),
                source: inPost ? 'job_description' : 'manual',
                sourceUrl: input.url || undefined,
                isRoleAddress: false
            }
        },
        { upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    const existing = await Outreach.findOne({ job: job._id, type: 'initial', status: { $ne: 'cancelled' } }).lean();
    if (existing) {
        return { jobId: String(job._id), outreachId: String(existing._id), status: 'exists', to: existing.toEmail, message: `An email for this post already exists (${existing.status}).` };
    }

    const summary = await runOutreach({ dryRun: false, gmail, gmailStatus, env, resolver, now, sleep, trigger: 'api', onlyJobId: String(job._id) });

    if (summary.status === 'blocked') {
        return { jobId: String(job._id), status: 'blocked', message: summary.problems.join('; ') };
    }

    const outreach = await Outreach.findOne({ job: job._id, type: 'initial', status: 'drafted' }).lean();
    if (!outreach) {
        const item = summary.plan.find(entry => entry.jobId === String(job._id));
        return { jobId: String(job._id), status: 'skipped', message: item?.reason || 'No draft could be created (already applied?)' };
    }

    return {
        jobId: String(job._id),
        outreachId: String(outreach._id),
        status: 'drafted',
        to: outreach.toEmail,
        subject: outreach.subject,
        body: outreach.bodyText,
        message: `Draft created in Gmail for ${outreach.toEmail}. Review it, then send from Gmail or with "Send now".`
    };
}
