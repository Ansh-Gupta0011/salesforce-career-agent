import express from 'express';
import { Job } from '../models/index.js';
import { loadCandidateContext } from '../services/analysis/candidateContext.js';
import { computeSkillGaps } from '../services/career/skillGap.js';

/*
 *   GET /api/career/skill-gaps   Career Improvement Agent (computed live from your jobs)
 */

const router = express.Router();

router.get('/skill-gaps', async (req, res, next) => {
    try {
        const context = await loadCandidateContext();
        const jobs = await Job.find({
            isActive: { $ne: false },
            'analysis.isSalesforceRelevant': true
        }, {
            title: 1, company: 1, location: 1, additionalLocations: 1, workMode: 1, description: 1, experience: 1,
            descriptionComplete: 1, recommendation: 1, matchScore: 1, requiredExperience: 1, analysis: 1, isActive: 1
        }).limit(1000).lean();

        res.json({ success: true, ...computeSkillGaps(jobs, context) });
    } catch (error) {
        next(error);
    }
});

export default router;
