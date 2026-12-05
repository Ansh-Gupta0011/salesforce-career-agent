import express from 'express';
import { AgentExecution } from '../models/index.js';
import { getSettings, updateSettings } from '../services/settings.js';
import { AGENTS, isRunning, runAgentTask, runPipeline, runWatch } from '../services/scheduler/runner.js';
import { scheduleStatus, startScheduler } from '../services/scheduler/scheduler.js';

/*
 *   GET  /api/settings              effective settings (secrets never included)
 *   PUT  /api/settings              update; the scheduler reloads immediately
 *   GET  /api/settings/schedule     scheduler on/off + next run per agent
 *   GET  /api/settings/runs         recent agent runs (monitoring)
 *   POST /api/settings/runs/:agent  run an agent now (discovery|analysis|outreach|replies|pipeline|watch)
 */

const router = express.Router();

router.get('/', async (req, res, next) => {
    try {
        res.json({ success: true, settings: await getSettings() });
    } catch (error) {
        next(error);
    }
});

router.put('/', async (req, res, next) => {
    try {
        const settings = await updateSettings(req.body);
        await startScheduler({ settings });
        res.json({ success: true, settings, schedule: scheduleStatus() });
    } catch (error) {
        next(error);
    }
});

router.get('/schedule', (req, res) => {
    res.json({ success: true, ...scheduleStatus(), running: AGENTS.filter(isRunning) });
});

router.get('/runs', async (req, res, next) => {
    try {
        const runs = await AgentExecution.find({})
            .sort({ startedAt: -1 })
            .limit(Math.min(Number(req.query.limit) || 40, 200))
            .select('agent trigger status stats failures startedAt finishedAt durationMs')
            .lean();
        res.json({
            success: true,
            runs: runs.map(run => ({ ...run, failures: (run.failures || []).map(failure => ({ message: failure.message, at: failure.at })) }))
        });
    } catch (error) {
        next(error);
    }
});

router.post('/runs/:agent', async (req, res, next) => {
    try {
        const { agent } = req.params;
        if (agent === 'pipeline') return res.json({ success: true, result: await runPipeline({ trigger: 'manual' }) });
        if (agent === 'watch') {
            const result = await runWatch({ trigger: 'manual' });
            if (result.status === 'skipped') return res.status(409).json({ success: false, message: result.reason });
            return res.json({ success: true, result });
        }
        if (!AGENTS.includes(agent)) return res.status(400).json({ success: false, message: `Unknown agent "${agent}"` });

        const result = await runAgentTask(agent, { trigger: 'manual' });
        res.status(result.status === 'skipped' ? 409 : 200).json({ success: result.status !== 'failed', result });
    } catch (error) {
        next(error);
    }
});

export default router;
