import express from 'express';
import mongoose from 'mongoose';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import HRContact from '../models/HRContact.js';
import { registrableDomain } from '../services/contacts/domain.js';
import { analyzeJob } from '../intelligence/analyzeJob.js';
import { toJobUpdate } from '../services/analysis/analysisAgent.js';
import { loadCandidateContext } from '../services/analysis/candidateContext.js';
import { buildJobFilter, CARD_PROJECTION, parseJobQuery, SORTS } from '../services/jobs/jobQuery.js';

/*
 *   GET  /api/jobs            filtered, paginated job cards
 *   GET  /api/jobs/facets     values for filter dropdowns
 *   GET  /api/jobs/:id        full job with evidence + application
 *   POST /api/jobs/score      analyze without saving
 *   POST /api/jobs            analyze and save a manually entered job
 */

const router = express.Router();

const MANUAL_FIELDS = [
    'title', 'company', 'location', 'jobUrl', 'description', 'experience',
    'salary', 'source', 'workMode', 'descriptionComplete', 'additionalLocations'
];

function pickJobFields(body = {}) {
    return Object.fromEntries(MANUAL_FIELDS.filter(key => body[key] !== undefined).map(key => [key, body[key]]));
}

function assertAnalyzable(job) {
    if (typeof job.title !== 'string' || !job.title.trim()) {
        throw Object.assign(new Error('title is required'), { status: 400 });
    }
    if (job.description !== undefined && typeof job.description !== 'string') {
        throw Object.assign(new Error('description must be a string'), { status: 400 });
    }
}

router.get('/', async (req, res, next) => {
    try {
        const params = parseJobQuery(req.query);
        const filter = buildJobFilter(params);

        const page = params.sort === 'posted'
            ? Job.aggregate([
                { $match: filter },
                { $addFields: { jobDate: { $ifNull: ['$postedAt', '$firstSeenAt'] } } },
                { $sort: SORTS.posted },
                { $skip: (params.page - 1) * params.limit },
                { $limit: params.limit },
                { $project: CARD_PROJECTION }
            ])
            : Job.find(filter, CARD_PROJECTION)
                .sort(SORTS[params.sort])
                .skip((params.page - 1) * params.limit)
                .limit(params.limit)
                .lean();

        const [jobs, total] = await Promise.all([
            page,
            Job.countDocuments(filter)
        ]);

        res.json({
            success: true,
            count: total,
            page: params.page,
            pages: Math.max(1, Math.ceil(total / params.limit)),
            limit: params.limit,
            jobs
        });
    } catch (error) {
        next(error);
    }
});

router.get('/facets', async (req, res, next) => {
    try {
        const active = { isActive: { $ne: false } };
        const [companies, roles, sources] = await Promise.all([
            Job.distinct('company', active),
            Job.distinct('analysis.roleCategory', active),
            Job.distinct('source', active)
        ]);

        res.json({
            success: true,
            companies: companies.sort(),
            roleCategories: roles.filter(Boolean).sort(),
            sources: sources.sort()
        });
    } catch (error) {
        next(error);
    }
});

router.get('/:id', async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            throw Object.assign(new Error('Invalid job id'), { status: 400 });
        }

        const job = await Job.findById(req.params.id).select('-llmAnalysis.facts').lean();

        if (!job) {
            throw Object.assign(new Error('Job not found'), { status: 404 });
        }

        const application = await Application.findOne({ job: job._id }).lean();
        const emails = [...new Set([...(job.contactEmails || []), job.contactResolution?.email].filter(Boolean))];
        const contacts = emails.length
            ? await HRContact.find({ email: { $in: emails } }).select('email name source doNotContact bounceCount verification').lean()
            : [];

        res.json({ success: true, job, application, contacts });
    } catch (error) {
        next(error);
    }
});

// Analyze a job without saving it.
router.post('/score', async (req, res, next) => {
    try {
        const job = pickJobFields(req.body);
        assertAnalyzable(job);

        const context = await loadCandidateContext({ allowBaseline: true });

        res.json({
            success: true,
            profileSource: context.source,
            matching: analyzeJob(job, context)
        });
    } catch (error) {
        next(error);
    }
});

// Analyze and save a job entered manually.
router.post('/', async (req, res, next) => {
    try {
        const fields = pickJobFields(req.body);
        assertAnalyzable(fields);

        const context = await loadCandidateContext();
        const matching = analyzeJob(fields, context);

        // `source` may only appear once in an update: in $set when given, else as the insert default.
        const update = { $set: { ...fields, ...toJobUpdate(matching) } };
        if (!fields.source) update.$setOnInsert = { source: 'Manual' };

        const job = await Job.findOneAndUpdate(
            { jobUrl: fields.jobUrl },
            update,
            { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
        );

        res.json({
            success: true,
            message: 'Job analyzed and saved',
            matching,
            job
        });
    } catch (error) {
        next(error);
    }
});

/*
 * POST /api/jobs/:id/contact  { email, name? }
 * The user adds an HR email they know (LinkedIn post, WhatsApp group, recruiter
 * message). Stored as a "manual" contact: trusted like an email in the posting.
 */
router.post('/:id/contact', async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) throw Object.assign(new Error('Invalid job id'), { status: 400 });

        const email = String(req.body?.email || '').trim().toLowerCase();
        const name = String(req.body?.name || '').trim().slice(0, 120) || undefined;
        if (!/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]{2,}$/.test(email) || email.length > 200) {
            throw Object.assign(new Error('Enter a valid email address'), { status: 400 });
        }

        const job = await Job.findById(req.params.id);
        if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });

        const existing = await HRContact.findOne({ email });
        if (existing?.doNotContact) {
            throw Object.assign(new Error(`${email} bounced or was blocked earlier; it won't be used`), { status: 409 });
        }

        const contact = await HRContact.findOneAndUpdate(
            { email },
            {
                $set: { companyName: job.company, ...(name ? { name } : {}) },
                $setOnInsert: { email, domain: registrableDomain(email.split('@')[1]), source: 'manual', isRoleAddress: false }
            },
            { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
        );

        job.contactEmails = [...new Set([...(job.contactEmails || []), email])];
        job.contactResolution = { status: 'found', email, tier: contact.source, tried: ['manual'], checkedAt: new Date() };
        await job.save();

        res.status(201).json({ success: true, contact, job: { _id: job._id, contactEmails: job.contactEmails } });
    } catch (error) {
        next(error);
    }
});

export default router;
