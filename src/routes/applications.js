import express from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { Application, APPLICATION_CHANNELS, APPLICATION_STATUSES, Job } from '../models/index.js';
import { loadCandidateContext } from '../services/analysis/candidateContext.js';
import { addInterview, applyStatus, getApplicationDetail, getReminders } from '../services/applications/workflow.js';

/*
 * Application tracker (Agent 5).
 *   GET    /api/applications                     list (+ counts per status)
 *   GET    /api/applications/reminders           follow-ups due, upcoming interviews, stale
 *   GET    /api/applications/:id                 detail + timeline + HR emails
 *   POST   /api/applications                     create/update for a job ("Mark applied")
 *   PATCH  /api/applications/:id                 status, follow-up date, recruiter, notes
 *   POST   /api/applications/:id/interviews      add interview
 *   PATCH  /api/applications/:id/interviews/:iid update interview (outcome, time, notes)
 *   DELETE /api/applications/:id/interviews/:iid remove interview
 *   POST   /api/applications/dismiss             hide a job from Ready to Apply / outreach
 */

const router = express.Router();
const fail = (status, message) => Object.assign(new Error(message), { status });
const objectId = z.string().refine(mongoose.isValidObjectId, 'Invalid id');
const followUpDays = () => env.OUTREACH_FOLLOW_UP_DAYS || 7;

function parse(schema, body) {
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success) throw fail(400, parsed.error.issues.map(issue => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; '));
    return parsed.data;
}

const dateOrNull = z.union([z.string().datetime({ offset: true }), z.null()]);

const UpsertSchema = z.object({
    jobId: objectId,
    status: z.enum(APPLICATION_STATUSES),
    channel: z.enum(APPLICATION_CHANNELS).optional(),
    notes: z.string().trim().max(2000).optional()
}).strict();

const PatchSchema = z.object({
    status: z.enum(APPLICATION_STATUSES).optional(),
    channel: z.enum(APPLICATION_CHANNELS).optional(),
    nextFollowUpAt: dateOrNull.optional(),
    notes: z.string().max(5000).optional(),
    recruiter: z.object({
        name: z.string().trim().max(120).optional(),
        email: z.union([z.string().trim().email(), z.literal('')]).optional(),
        phone: z.string().trim().max(20).optional(),
        linkedinUrl: z.union([z.string().trim().url(), z.literal('')]).optional()
    }).strict().optional()
}).strict();

const InterviewSchema = z.object({
    round: z.string().trim().min(1).max(80),
    scheduledAt: z.string().datetime({ offset: true }),
    mode: z.enum(['Phone', 'Video', 'Onsite', 'Other']).default('Video'),
    notes: z.string().trim().max(2000).optional()
}).strict();

const InterviewPatchSchema = z.object({
    round: z.string().trim().min(1).max(80).optional(),
    scheduledAt: z.string().datetime({ offset: true }).optional(),
    mode: z.enum(['Phone', 'Video', 'Onsite', 'Other']).optional(),
    outcome: z.enum(['Pending', 'Passed', 'Failed', 'Cancelled']).optional(),
    notes: z.string().trim().max(2000).optional()
}).strict();

async function loadApplication(id) {
    if (!mongoose.isValidObjectId(id)) throw fail(400, 'Invalid application id');
    const application = await Application.findById(id);
    if (!application) throw fail(404, 'Application not found');
    return application;
}

async function respondDetail(res, id) {
    res.json({ success: true, ...(await getApplicationDetail(id)) });
}

router.get('/', async (req, res, next) => {
    try {
        const status = req.query.status ? String(req.query.status) : null;
        if (status && !APPLICATION_STATUSES.includes(status)) throw fail(400, 'Unknown status');

        const filter = status ? { status } : {};
        const [items, countsRaw] = await Promise.all([
            Application.find(filter)
                .populate('job', 'title company location jobUrl recommendation matchScore')
                .sort({ updatedAt: -1 })
                .limit(300)
                .lean(),
            Application.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
        ]);

        const counts = Object.fromEntries(APPLICATION_STATUSES.map(name => [name, 0]));
        for (const row of countsRaw) counts[row._id] = row.count;

        res.json({
            success: true,
            counts,
            items: items.map(item => ({
                _id: item._id,
                job: item.job,
                status: item.status,
                channel: item.channel,
                appliedAt: item.appliedAt,
                nextFollowUpAt: item.nextFollowUpAt,
                interviews: item.interviews?.length || 0,
                nextInterviewAt: (item.interviews || [])
                    .filter(interview => interview.outcome === 'Pending' && new Date(interview.scheduledAt) >= new Date())
                    .map(interview => interview.scheduledAt)
                    .sort()[0] || null,
                recruiter: item.recruiter,
                updatedAt: item.updatedAt
            }))
        });
    } catch (error) {
        next(error);
    }
});

router.get('/reminders', async (req, res, next) => {
    try {
        res.json({ success: true, ...(await getReminders()) });
    } catch (error) {
        next(error);
    }
});

router.get('/:id', async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) throw fail(400, 'Invalid application id');
        const detail = await getApplicationDetail(req.params.id);
        if (!detail) throw fail(404, 'Application not found');
        res.json({ success: true, ...detail });
    } catch (error) {
        next(error);
    }
});

router.post('/', async (req, res, next) => {
    try {
        const { jobId, status, channel, notes } = parse(UpsertSchema, req.body);
        if (!await Job.exists({ _id: jobId })) throw fail(404, 'Job not found');
        const { candidate } = await loadCandidateContext();

        const application = await Application.findOne({ job: jobId }) || new Application({ job: jobId, candidate: candidate._id });
        if (channel) application.channel = channel;
        if (notes) application.notes = [application.notes, notes].filter(Boolean).join('\n').slice(-5000);
        applyStatus(application, status, { source: 'user', followUpDays: followUpDays() });
        if (application.isNew) application.$locals.statusSource = 'user';
        await application.save();

        res.json({ success: true, application });
    } catch (error) {
        next(error);
    }
});

router.post('/dismiss', async (req, res, next) => {
    try {
        const jobId = String(req.body?.jobId || '');
        if (!mongoose.isValidObjectId(jobId)) throw fail(400, 'Invalid jobId');
        const job = await Job.findByIdAndUpdate(jobId, { $set: { dismissedAt: new Date() } }, { new: true });
        if (!job) throw fail(404, 'Job not found');
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.patch('/:id', async (req, res, next) => {
    try {
        const data = parse(PatchSchema, req.body);
        const application = await loadApplication(req.params.id);

        if (data.channel) application.channel = data.channel;
        if (data.notes !== undefined) application.notes = data.notes;
        if (data.recruiter) {
            const current = application.recruiter?.toObject?.() || {};
            application.recruiter = Object.fromEntries(
                Object.entries({ ...current, ...data.recruiter }).filter(([, value]) => value !== '')
            );
        }
        if (data.nextFollowUpAt !== undefined) {
            application.nextFollowUpAt = data.nextFollowUpAt ? new Date(data.nextFollowUpAt) : undefined;
        }
        if (data.status) applyStatus(application, data.status, { source: 'user', followUpDays: followUpDays() });

        await application.save();
        await respondDetail(res, application._id);
    } catch (error) {
        next(error);
    }
});

router.post('/:id/interviews', async (req, res, next) => {
    try {
        const data = parse(InterviewSchema, req.body);
        const application = await loadApplication(req.params.id);
        addInterview(application, { ...data, scheduledAt: new Date(data.scheduledAt) });
        await application.save();
        await respondDetail(res.status(201), application._id);
    } catch (error) {
        next(error);
    }
});

router.patch('/:id/interviews/:interviewId', async (req, res, next) => {
    try {
        const data = parse(InterviewPatchSchema, req.body);
        const application = await loadApplication(req.params.id);
        const interview = application.interviews.id(req.params.interviewId);
        if (!interview) throw fail(404, 'Interview not found');

        interview.set({ ...data, ...(data.scheduledAt ? { scheduledAt: new Date(data.scheduledAt) } : {}) });
        await application.save();
        await respondDetail(res, application._id);
    } catch (error) {
        next(error);
    }
});

router.delete('/:id/interviews/:interviewId', async (req, res, next) => {
    try {
        const application = await loadApplication(req.params.id);
        const interview = application.interviews.id(req.params.interviewId);
        if (!interview) throw fail(404, 'Interview not found');
        interview.deleteOne();
        await application.save();
        await respondDetail(res, application._id);
    } catch (error) {
        next(error);
    }
});

export default router;
