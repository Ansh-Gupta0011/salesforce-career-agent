import express from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectionStatus } from '../integrations/gmail/auth.js';
import { getGmailClient } from '../integrations/gmail/gmailClient.js';
import { Application, Job, Outreach } from '../models/index.js';
import { loadCandidateContext } from '../services/analysis/candidateContext.js';
import { createContactResolver } from '../services/contacts/contactResolver.js';
import { checkReadiness, runOutreach } from '../services/outreach/outreachAgent.js';
import { runReplySync } from '../services/outreach/replySync.js';
import { createHttpClient } from '../utils/http.js';
import { effectiveEnv } from '../services/settings.js';

/*
 *   GET  /api/outreach/readiness      what's missing before emails can go out
 *   GET  /api/outreach                outreach log (newest first)
 *   GET  /api/outreach/ready          "Ready to Apply": good jobs with no HR email
 *   POST /api/outreach/preview        dry run: what the agent would do now
 *   POST /api/outreach/run            run outreach now (mode, window, cap apply)
 *   POST /api/outreach/sync           check Gmail for sent drafts / replies / bounces
 *   POST /api/outreach/:id/send       send a drafted email now (user approval)
 *   POST /api/outreach/:id/cancel     cancel a queued/drafted email
 */

const router = express.Router();
const fail = (status, message) => Object.assign(new Error(message), { status });
let running = false;


async function gmailContext() {
    const status = await connectionStatus().catch(() => ({ connected: false }));
    const gmail = status.connected ? await getGmailClient().catch(() => null) : null;
    return { status, gmail };
}

function resolverFor(cfg) {
    return createContactResolver({ http: createHttpClient({ minIntervalMs: 1000, timeout: 15000 }), env: cfg });
}

// Settings saved on the Settings page override .env for every request.
router.use(async (req, res, next) => {
    try {
        req.cfg = await effectiveEnv(env);
        next();
    } catch (error) {
        next(error);
    }
});

async function exclusive(res, fn) {
    if (running) return res.status(409).json({ success: false, message: 'Outreach is already running' });
    running = true;
    try {
        return await fn();
    } finally {
        running = false;
    }
}

router.get('/readiness', async (req, res, next) => {
    try {
        const { candidate } = await loadCandidateContext();
        const { status, gmail } = await gmailContext();
        const { problems } = await checkReadiness({ candidate, gmail, dryRun: false, gmailStatus: status });

        res.json({
            success: true,
            ready: problems.length === 0,
            problems,
            gmail: { configured: status.configured, connected: status.connected, missingScopes: status.missingScopes || [] },
            settings: {
                mode: req.cfg.OUTREACH_MODE,
                dailyCap: req.cfg.OUTREACH_DAILY_CAP,
                sendWindow: req.cfg.OUTREACH_SEND_WINDOW,
                label: req.cfg.GMAIL_LABEL_NAME,
                minScore: req.cfg.OUTREACH_MIN_SCORE,
                recommendations: req.cfg.OUTREACH_RECOMMENDATIONS,
                followUpDays: req.cfg.OUTREACH_FOLLOW_UP_DAYS,
                verifier: env.HUNTER_API_KEY ? 'hunter' : env.ZEROBOUNCE_API_KEY ? 'zerobounce' : 'none'
            }
        });
    } catch (error) {
        next(error);
    }
});

router.get('/', async (req, res, next) => {
    try {
        const filter = req.query.status ? { status: String(req.query.status) } : {};
        const items = await Outreach.find(filter)
            .populate('job', 'title company jobUrl recommendation matchScore')
            .sort({ createdAt: -1 })
            .limit(200)
            .lean();
        res.json({ success: true, items });
    } catch (error) {
        next(error);
    }
});

router.get('/ready', async (req, res, next) => {
    try {
        const contacted = await Outreach.distinct('job', { status: { $ne: 'cancelled' } });
        const progressed = await Application.distinct('job', { status: { $nin: ['New', 'Shortlisted'] } });

        const jobs = await Job.find({
            isActive: { $ne: false },
            dismissedAt: null,
            recommendation: { $in: req.cfg.OUTREACH_RECOMMENDATIONS.split(',').map(value => value.trim()).concat('Stretch Role') },
            _id: { $nin: [...contacted, ...progressed] }
        }, {
            title: 1, company: 1, location: 1, workMode: 1, jobUrl: 1, source: 1, matchScore: 1, recommendation: 1,
            postedAt: 1, firstSeenAt: 1, contactResolution: 1, 'requiredExperience.overallMinYears': 1,
            'requiredExperience.overallMaxYears': 1, 'analysis.matchedMandatorySkills': 1, 'analysis.missingMandatorySkills': 1
        }).sort({ matchScore: -1 }).limit(100).lean();

        res.json({ success: true, jobs });
    } catch (error) {
        next(error);
    }
});

router.post('/preview', async (req, res, next) => {
    try {
        const summary = await runOutreach({ dryRun: true, env: req.cfg, resolver: resolverFor(req.cfg) });
        res.json({ success: true, summary });
    } catch (error) {
        next(error);
    }
});

router.post('/run', (req, res, next) => exclusive(res, async () => {
    try {
        const { status, gmail } = await gmailContext();
        const summary = await runOutreach({ dryRun: false, gmail, gmailStatus: status, env: req.cfg, resolver: resolverFor(req.cfg), trigger: 'api' });
        res.status(summary.status === 'blocked' ? 409 : 200).json({ success: summary.status !== 'blocked', summary });
    } catch (error) {
        next(error);
    }
}));

router.post('/sync', (req, res, next) => exclusive(res, async () => {
    try {
        const { gmail } = await gmailContext();
        if (!gmail) throw fail(409, 'Connect Gmail first');
        const summary = await runReplySync({ gmail, dryRun: false, trigger: 'api', followUpDays: req.cfg.OUTREACH_FOLLOW_UP_DAYS });
        res.json({ success: true, summary });
    } catch (error) {
        next(error);
    }
}));

// Draft an application email for ONE job the user chose (always a draft, never sent).
router.post('/job/:jobId/draft', (req, res, next) => exclusive(res, async () => {
    try {
        if (!mongoose.isValidObjectId(req.params.jobId)) throw fail(400, 'Invalid job id');
        if (!await Job.exists({ _id: req.params.jobId })) throw fail(404, 'Job not found');

        const { status, gmail } = await gmailContext();
        const summary = await runOutreach({
            dryRun: false, gmail, gmailStatus: status, env: req.cfg, resolver: resolverFor(req.cfg), trigger: 'api', onlyJobId: req.params.jobId
        });

        const item = summary.plan.find(entry => entry.jobId === req.params.jobId);
        if (summary.status === 'blocked') return res.status(409).json({ success: false, message: summary.problems.join('; '), summary });
        if (summary.drafted === 1) return res.json({ success: true, message: `Draft created in Gmail for ${item?.to}. Review and send it from Gmail or the HR Outreach page.`, summary });

        const reason = item?.reason
            || (await Outreach.exists({ job: req.params.jobId, type: 'initial', status: { $ne: 'cancelled' } }) ? 'An email for this job already exists (see HR Outreach)' : null)
            || 'Already applied, or no draft could be created';
        res.status(409).json({ success: false, message: reason, summary });
    } catch (error) {
        next(error);
    }
}));

router.post('/:id/send', async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) throw fail(400, 'Invalid id');
        const outreach = await Outreach.findById(req.params.id);
        if (!outreach) throw fail(404, 'Not found');
        if (outreach.status !== 'drafted' || !outreach.gmail?.draftId) throw fail(409, `Only drafted emails can be sent (status: ${outreach.status})`);

        const { gmail } = await gmailContext();
        if (!gmail) throw fail(409, 'Connect Gmail first');

        const sent = await gmail.sendDraft(outreach.gmail.draftId);
        if (outreach.gmail.labelId) await gmail.addLabels(sent.messageId, [outreach.gmail.labelId]).catch(() => {});
        const meta = await gmail.getMessageMeta(sent.messageId).catch(() => ({}));

        outreach.status = 'sent';
        outreach.sentAt = new Date();
        outreach.gmail.messageId = sent.messageId;
        outreach.gmail.threadId = sent.threadId;
        outreach.gmail.rfcMessageId = meta.rfcMessageId || outreach.gmail.rfcMessageId;
        await outreach.save();

        if (outreach.type === 'initial') {
            const application = await Application.findOne({ job: outreach.job });
            if (application) {
                application.status = 'Applied';
                application.appliedAt = application.appliedAt || new Date();
                application.nextFollowUpAt = new Date(Date.now() + req.cfg.OUTREACH_FOLLOW_UP_DAYS * 86400000);
                application.$locals.statusSource = 'user';
                application.$locals.statusNote = `Approved and sent to ${outreach.toEmail}`;
                await application.save();
            }
        }

        res.json({ success: true, outreach });
    } catch (error) {
        next(error);
    }
});

router.post('/:id/cancel', async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) throw fail(400, 'Invalid id');
        const outreach = await Outreach.findOneAndUpdate(
            { _id: req.params.id, status: { $in: ['queued', 'drafted'] } },
            { $set: { status: 'cancelled' } },
            { new: true }
        );
        if (!outreach) throw fail(409, 'Only queued or drafted emails can be cancelled');
        res.json({ success: true, outreach, note: outreach.gmail?.draftId ? 'The Gmail draft itself was left in place; delete it in Gmail if you like.' : undefined });
    } catch (error) {
        next(error);
    }
});

export default router;
