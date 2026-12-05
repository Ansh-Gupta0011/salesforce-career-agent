import { connectionStatus } from '../../integrations/gmail/auth.js';
import { getGmailClient } from '../../integrations/gmail/gmailClient.js';
import AgentExecution from '../../models/AgentExecution.js';
import { createHttpClient } from '../../utils/http.js';
import { createLogger } from '../../utils/logger.js';
import { runAnalysis } from '../analysis/analysisAgent.js';
import { createContactResolver } from '../contacts/contactResolver.js';
import { runDiscovery } from '../discovery/discoveryAgent.js';
import { runOutreach } from '../outreach/outreachAgent.js';
import { runReplySync } from '../outreach/replySync.js';
import { notifyNews } from '../notify/notifier.js';
import { envFor, getSettings, searchFor } from '../settings.js';

/*
 * Runs one agent with the current settings. Used by the scheduler and by
 * "Run now" buttons. One run per agent at a time (in-process lock); every
 * run — including blocked or crashed ones — leaves an AgentExecution record
 * so the Activity view shows exactly what happened.
 */

const log = createLogger('runner');
const running = new Set();

export const AGENTS = ['discovery', 'analysis', 'outreach', 'replies'];
const EXECUTION_NAME = { discovery: 'discovery', analysis: 'analyzer', outreach: 'outreach', replies: 'reply_sync' };

async function gmailOrNull() {
    const status = await connectionStatus().catch(() => ({ connected: false }));
    const gmail = status.connected ? await getGmailClient().catch(() => null) : null;
    return { status, gmail };
}

const defaultRunners = {
    async discovery({ trigger, env, settings }) {
        return runDiscovery({ dryRun: false, trigger, env, search: searchFor(settings) });
    },

    async analysis({ trigger, env }) {
        return runAnalysis({ dryRun: false, trigger, env });
    },

    async outreach({ trigger, env }) {
        const { status, gmail } = await gmailOrNull();
        return runOutreach({
            dryRun: false,
            gmail,
            gmailStatus: status,
            env,
            trigger,
            resolver: createContactResolver({ http: createHttpClient({ minIntervalMs: 1000, timeout: 15000 }), env })
        });
    },

    async replies({ trigger, env }) {
        const { gmail } = await gmailOrNull();
        if (!gmail) return { status: 'blocked', problems: ['Gmail not connected'] };
        return runReplySync({ gmail, dryRun: false, trigger, followUpDays: env.OUTREACH_FOLLOW_UP_DAYS });
    }
};

function brief(agent, result) {
    if (!result) return {};
    switch (agent) {
        case 'discovery': return { status: result.status, totals: result.totals, expired: result.expired };
        case 'analysis': return { status: result.status, analyzed: result.analyzed, failed: result.failed, byRecommendation: result.byRecommendation, llmCalls: result.llm?.calls };
        case 'outreach': return { status: result.status, sent: result.sent, drafted: result.drafted, followUps: result.followUps, noContact: result.noContact, problems: result.problems };
        case 'replies': return { status: result.status || (result.errors?.length ? 'partial' : 'success'), replies: result.replies, bounces: result.bounces, draftsSent: result.draftsSent, problems: result.problems };
        default: return result;
    }
}

export function isRunning(agent) {
    return running.has(agent);
}

/**
 * @returns {{ agent, status: 'success'|'partial'|'failed'|'blocked'|'skipped', summary }}
 */
export async function runAgentTask(agent, { trigger = 'manual', runners = defaultRunners } = {}) {
    if (!AGENTS.includes(agent)) throw Object.assign(new Error(`Unknown agent "${agent}"`), { status: 400 });
    if (running.has(agent)) return { agent, status: 'skipped', summary: { reason: 'Already running' } };

    running.add(agent);
    const started = Date.now();

    try {
        const settings = await getSettings();
        const env = envFor(settings);
        const result = await runners[agent]({ trigger, env, settings });
        const summary = brief(agent, result);
        const status = summary.status || 'success';

        // Blocked runs return before the agent writes its own record; log them here.
        if (status === 'blocked') {
            await AgentExecution.create({
                agent: EXECUTION_NAME[agent], trigger, status: 'failed', startedAt: new Date(started),
                finishedAt: new Date(), durationMs: Date.now() - started,
                stats: { blocked: true, problems: summary.problems },
                failures: [{ message: `Blocked: ${(summary.problems || []).join('; ') || 'not ready'}` }]
            });
        }

        log.info(`${agent} (${trigger}) finished: ${status}`);
        return { agent, status, summary };
    } catch (error) {
        log.error(`${agent} (${trigger}) crashed`, error);
        await AgentExecution.create({
            agent: EXECUTION_NAME[agent], trigger, status: 'failed', startedAt: new Date(started),
            finishedAt: new Date(), durationMs: Date.now() - started,
            failures: [{ message: error.message, stack: error.stack }]
        }).catch(() => {});
        return { agent, status: 'failed', summary: { error: error.message } };
    } finally {
        running.delete(agent);
    }
}

/**
 * Hourly job watch: find -> score -> draft HR emails (always DRAFTS here, even in
 * auto mode: the user asked to be told and to send them) -> notify right away.
 */
let watching = false;
export async function runWatch({ trigger = 'cron', runners = defaultRunners, notify = notifyNews } = {}) {
    if (watching) return { status: 'skipped', reason: 'Already running' };
    watching = true;
    try {
        const settings = await getSettings();
        if (!settings.watch.enabled) return { status: 'skipped', reason: 'Hourly watch is off' };

        const discovery = await runAgentTask('discovery', { trigger, runners });
        const analysis = await runAgentTask('analysis', { trigger, runners });
        const draftOnly = { ...runners, outreach: context => runners.outreach({ ...context, env: { ...context.env, OUTREACH_MODE: 'draft' } }) };
        const outreach = await runAgentTask('outreach', { trigger: 'api', runners: draftOnly });

        const { gmail } = await gmailOrNull();
        const notified = await notify({ gmail, watch: settings.watch, recommendations: settings.outreach.recommendations });
        log.info(`watch (${trigger}) finished: ${notified.drafts} draft(s), ${notified.matches} other match(es)`);
        return { status: 'success', discovery, analysis, outreach, notified };
    } catch (error) {
        log.error('watch crashed', error);
        return { status: 'failed', error: error.message };
    } finally {
        watching = false;
    }
}

/** Discovery then analysis, as one "find & score new jobs" action. */
export async function runPipeline({ trigger = 'manual', runners } = {}) {
    const discovery = await runAgentTask('discovery', { trigger, runners });
    const analysis = await runAgentTask('analysis', { trigger, runners });
    return { discovery, analysis };
}
