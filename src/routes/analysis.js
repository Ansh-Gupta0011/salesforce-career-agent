import express from 'express';
import { Job } from '../models/index.js';
import { loadCandidateContext } from '../services/analysis/candidateContext.js';
import { runAnalysis, staleFilter } from '../services/analysis/analysisAgent.js';

/*
 *   GET  /api/analysis/status    how many jobs need (re-)scoring
 *   POST /api/analysis/rescore   re-score stale jobs now (rules + cached LLM facts;
 *                                no new LLM calls, so it is fast and free)
 */

const router = express.Router();
let running = false;

router.get('/status', async (req, res, next) => {
    try {
        const { candidate } = await loadCandidateContext();
        const stale = await Job.countDocuments(staleFilter(candidate.profileVersion ?? 0));
        res.json({ success: true, staleJobs: stale, profileVersion: candidate.profileVersion ?? 0, running });
    } catch (error) {
        next(error);
    }
});

router.post('/rescore', async (req, res, next) => {
    if (running) {
        return res.status(409).json({ success: false, message: 'A re-score is already running' });
    }

    running = true;

    try {
        const summary = await runAnalysis({ dryRun: false, useLlm: false, trigger: 'api' });
        res.json({
            success: true,
            analyzed: summary.analyzed,
            failed: summary.failed,
            byRecommendation: summary.byRecommendation
        });
    } catch (error) {
        next(error);
    } finally {
        running = false;
    }
});

export default router;
