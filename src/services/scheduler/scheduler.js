import cron from 'node-cron';
import { env as baseEnv } from '../../config/env.js';
import AgentExecution from '../../models/AgentExecution.js';
import { createLogger } from '../../utils/logger.js';
import { inSendWindow, parseWindow, zonedParts } from '../../outreach/time.js';
import { getSettings } from '../settings.js';
import { AGENTS, runAgentTask, runWatch } from './runner.js';

/*
 * Daily automation (node-cron, India time by default):
 *   discovery  07:00     find new jobs
 *   analysis   08:00     score them (rules + cached/limited LLM)
 *   outreach   10:30 Mon–Fri  draft/send HR emails (all outreach guards apply)
 *   replies    18:00     sync Gmail replies, bounces, sent drafts
 *
 * Catch-up: a laptop may be asleep at 07:00. Every 30 minutes the scheduler
 * checks whether discovery/analysis/replies have succeeded in the last 24h and
 * runs any that haven't. Outreach is caught up too: on a weekday, once the
 * send window has opened, if the daily (cron) outreach hasn't succeeded today.
 * Auto mode only catches up inside the window; drafts can be made any time after.
 */

const log = createLogger('scheduler');
const EXECUTION_NAME = { discovery: 'discovery', analysis: 'analyzer', outreach: 'outreach', replies: 'reply_sync' };
const CATCH_UP = ['discovery', 'analysis', 'replies'];
const DAY = 24 * 60 * 60 * 1000;

let tasks = [];
let currentConfig = null;

export async function lastSuccess(agent) {
    const run = await AgentExecution.findOne({ agent: EXECUTION_NAME[agent], status: { $in: ['success', 'partial'] } })
        .sort({ startedAt: -1 }).select('startedAt').lean();
    return run?.startedAt || null;
}

const WEEKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);

/** Should the daily outreach run now because its 10:30 run was missed (Mac asleep, agent off)? */
export async function outreachDue({ now = new Date(), outreach, timeZone = baseEnv.TZ || 'Asia/Kolkata' }) {
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(now);
    if (!WEEKDAYS.has(weekday)) return false;

    const { dayKey, minutes } = zonedParts(now, timeZone);
    if (minutes < parseWindow(outreach.sendWindow).start) return false;
    if (outreach.mode === 'auto' && !inSendWindow(now, outreach.sendWindow, timeZone)) return false;

    // Only the daily batch counts: a single "Email HR from this post" draft (trigger api) doesn't.
    const last = await AgentExecution.findOne({ agent: 'outreach', trigger: 'cron', status: { $in: ['success', 'partial'] } })
        .sort({ startedAt: -1 }).select('startedAt').lean();
    return !last || zonedParts(new Date(last.startedAt), timeZone).dayKey !== dayKey;
}

export async function catchUp({ now = new Date(), run = runAgentTask, settings } = {}) {
    const ran = [];
    for (const agent of CATCH_UP) {
        const last = await lastSuccess(agent);
        if (!last || now - new Date(last) > DAY) {
            log.info(`Catch-up: ${agent} has not succeeded in 24h, running now`);
            await run(agent, { trigger: 'cron' });
            ran.push(agent);
        }
    }

    const config = settings || await getSettings();
    if (await outreachDue({ now, outreach: config.outreach })) {
        log.info('Catch-up: today\'s outreach run was missed, running now');
        await run('outreach', { trigger: 'cron' });
        ran.push('outreach');
    }
    return ran;
}

export async function stopScheduler() {
    for (const task of tasks) await task.task.destroy();
    tasks = [];
    currentConfig = null;
}

export const WATCH_CRON = '5 * * * *'; // every hour at :05

export async function startScheduler({ settings, timezone = baseEnv.TZ || 'Asia/Kolkata', run = runAgentTask, watch = runWatch } = {}) {
    await stopScheduler();
    const config = settings || await getSettings();
    currentConfig = config.scheduler;

    if (!config.scheduler.enabled) {
        log.info('Scheduler is off');
        return [];
    }

    for (const agent of AGENTS) {
        const expression = config.scheduler[agent];
        const task = cron.schedule(expression, () => run(agent, { trigger: 'cron' }), {
            timezone, name: `career-${agent}`, noOverlap: true
        });
        tasks.push({ agent, expression, task });
    }

    if (config.watch?.enabled) {
        const watchTask = cron.schedule(WATCH_CRON, () => watch({ trigger: 'cron' }), { timezone, name: 'career-watch', noOverlap: true });
        tasks.push({ agent: 'watch', expression: WATCH_CRON, task: watchTask });
    }

    const catchUpTask = cron.schedule('*/30 * * * *', () => catchUp({ run }), { timezone, name: 'career-catch-up', noOverlap: true });
    tasks.push({ agent: 'catch-up', expression: '*/30 * * * *', task: catchUpTask });

    log.info(`Scheduler on (${timezone}): ${AGENTS.map(agent => `${agent} "${config.scheduler[agent]}"`).join(', ')}`);
    return scheduleStatus();
}

export function scheduleStatus() {
    return {
        enabled: Boolean(currentConfig?.enabled),
        jobs: tasks.map(({ agent, expression, task }) => ({ agent, expression, nextRun: task.getNextRun() }))
    };
}
