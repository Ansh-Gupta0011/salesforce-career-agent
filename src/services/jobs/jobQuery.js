import { z } from 'zod';
import { RECOMMENDATIONS, ROLE_CATEGORIES, WORK_MODES } from '../../models/constants.js';

/*
 * Validates dashboard filter query params and turns them into a Mongo query.
 * All free-text filters are regex-escaped (no injection of regex syntax).
 */

const list = allowed => z
    .string()
    .optional()
    .transform(value => (value ? value.split(',').map(item => item.trim()).filter(Boolean) : []))
    .refine(values => values.every(value => allowed.includes(value)), { message: `Allowed: ${allowed.join(', ')}` });

const text = z.string().trim().max(100).optional();

export const JobQuerySchema = z.object({
    recommendation: list(RECOMMENDATIONS),
    roleCategory: list(ROLE_CATEGORIES),
    workMode: list(WORK_MODES),
    q: text,
    location: text,
    company: text,
    source: text,
    minScore: z.coerce.number().min(0).max(100).optional(),
    maxExperience: z.coerce.number().min(0).max(40).optional(),
    postedWithinDays: z.coerce.number().int().min(1).max(365).optional(),
    includeClosed: z.enum(['true', 'false']).optional().transform(value => value === 'true'),
    sort: z.enum(['score', 'posted', 'discovered']).default('posted'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
});

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const contains = value => ({ $regex: escapeRegex(value), $options: 'i' });

export function parseJobQuery(query) {
    const parsed = JobQuerySchema.safeParse(query);

    if (!parsed.success) {
        const message = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ');
        throw Object.assign(new Error(`Invalid filters: ${message}`), { status: 400 });
    }

    return parsed.data;
}

export function buildJobFilter(params, now = new Date()) {
    const and = [];

    if (!params.includeClosed) and.push({ isActive: { $ne: false } });
    if (params.recommendation.length) and.push({ recommendation: { $in: params.recommendation } });
    if (params.roleCategory.length) and.push({ 'analysis.roleCategory': { $in: params.roleCategory } });
    if (params.workMode.length) and.push({ workMode: { $in: params.workMode } });
    if (params.location) and.push({ $or: [{ location: contains(params.location) }, { additionalLocations: contains(params.location) }] });
    if (params.company) and.push({ company: contains(params.company) });
    if (params.source) and.push({ source: contains(params.source) });
    if (params.q) and.push({ $or: [{ title: contains(params.q) }, { company: contains(params.q) }] });
    if (params.minScore !== undefined) and.push({ matchScore: { $gte: params.minScore } });

    if (params.maxExperience !== undefined) {
        // Unverified requirements are kept: they may well be suitable.
        and.push({
            $or: [
                { 'requiredExperience.overallMinYears': { $lte: params.maxExperience } },
                { 'requiredExperience.overallMinYears': null }
            ]
        });
    }

    if (params.postedWithinDays) {
        const since = new Date(now.getTime() - params.postedWithinDays * 24 * 60 * 60 * 1000);
        and.push({ $or: [{ postedAt: { $gte: since } }, { postedAt: null, firstSeenAt: { $gte: since } }] });
    }

    return and.length ? { $and: and } : {};
}

export const SORTS = {
    score: { matchScore: -1, postedAt: -1, _id: 1 },
    // Newest first by the job's date: posted date, or when it was found if the source gave none.
    posted: { jobDate: -1, matchScore: -1, _id: 1 },
    discovered: { firstSeenAt: -1, _id: 1 }
};

// Fields needed for job cards (no full description / LLM payload).
export const CARD_PROJECTION = {
    title: 1,
    company: 1,
    location: 1,
    additionalLocations: 1,
    workMode: 1,
    employmentType: 1,
    jobUrl: 1,
    source: 1,
    salary: 1,
    postedAt: 1,
    firstSeenAt: 1,
    isActive: 1,
    matchScore: 1,
    recommendation: 1,
    descriptionComplete: 1,
    contactEmails: 1,
    'requiredExperience.overallMinYears': 1,
    'requiredExperience.overallMaxYears': 1,
    'requiredExperience.confidence': 1,
    'analysis.roleCategory': 1,
    'analysis.seniority': 1,
    'analysis.matchedMandatorySkills': 1,
    'analysis.missingMandatorySkills': 1,
    'analysis.hardRuleTriggered': 1,
    'analysis.llmUsed': 1,
    'analysis.redFlags': 1
};
