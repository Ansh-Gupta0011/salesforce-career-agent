import express from 'express';
import { AgentExecution, Application, Job, RECOMMENDATIONS, APPLICATION_STATUSES } from '../models/index.js';

/*
 * GET /api/stats — numbers for the dashboard.
 */

const router = express.Router();

router.get('/', async (req, res, next) => {
    try {
        const now = new Date();
        const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const active = { isActive: { $ne: false } };

        const [all, activeCount, newThisWeek, byRecommendationRaw, byStatusRaw, lastRuns] = await Promise.all([
            Job.countDocuments(),
            Job.countDocuments(active),
            // Legacy records have no firstSeenAt: fall back to when the record was created.
            Job.countDocuments({
                ...active,
                $or: [
                    { firstSeenAt: { $gte: weekAgo } },
                    { firstSeenAt: null, createdAt: { $gte: weekAgo } }
                ]
            }),
            Job.aggregate([{ $match: active }, { $group: { _id: '$recommendation', count: { $sum: 1 } } }]),
            Application.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
            AgentExecution.aggregate([
                { $sort: { startedAt: -1 } },
                { $group: { _id: '$agent', last: { $first: '$$ROOT' } } },
                { $project: { _id: 0, agent: '$_id', status: '$last.status', startedAt: '$last.startedAt', durationMs: '$last.durationMs', stats: '$last.stats' } }
            ])
        ]);

        const byRecommendation = Object.fromEntries(RECOMMENDATIONS.map(name => [name, 0]));
        for (const row of byRecommendationRaw) byRecommendation[row._id || 'Pending'] += row.count;

        const applications = Object.fromEntries(APPLICATION_STATUSES.map(name => [name, 0]));
        for (const row of byStatusRaw) applications[row._id] = row.count;

        res.json({
            success: true,
            jobs: { all, active: activeCount, newThisWeek, byRecommendation },
            applications,
            lastRuns
        });
    } catch (error) {
        next(error);
    }
});

export default router;
