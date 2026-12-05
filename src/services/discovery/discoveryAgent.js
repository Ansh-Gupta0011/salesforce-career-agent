import { env as defaultEnv } from '../../config/env.js';
import defaultCollectors from '../../collectors/index.js';
import { finalizeJob } from '../../collectors/normalize.js';
import { canonicalizeUrl } from '../../models/Job.js';
import AgentExecution from '../../models/AgentExecution.js';
import { createHttpClient } from '../../utils/http.js';
import { createLogger } from '../../utils/logger.js';
import { expireJobs, saveJobs } from './jobRepository.js';

/*
 * Agent 1 — Job Discovery.
 *
 * collect (each source isolated) -> normalize -> validate -> in-batch dedupe
 * -> save with cross-run / cross-source dedupe -> expire closed jobs.
 *
 * dryRun (default) performs every read and lookup but writes nothing.
 */

const log = createLogger('discovery');

function batchKey(job) {
    return job.sourceJobId ? `${job.source}|${job.sourceJobId}` : canonicalizeUrl(job.jobUrl);
}

export async function collectFromSource(collector, { http, env, search }) {
    const stats = {
        source: collector.label,
        enabled: false,
        fetched: 0,
        normalized: 0,
        filteredOut: 0,
        invalid: 0,
        invalidSamples: [],
        partialFailures: [],
        error: null,
        durationMs: 0
    };

    const started = Date.now();
    const jobs = [];
    let completeScopes = [];

    try {
        const status = await collector.isEnabled(env);
        stats.enabled = status.enabled;

        if (!status.enabled) {
            stats.reason = status.reason;
            return { stats, jobs, completeScopes };
        }

        const result = await collector.fetch({ http, env, search, log: createLogger(`collector:${collector.name}`) });
        const items = result.items || [];

        stats.fetched = items.length;
        stats.partialFailures = result.partialFailures || [];

        for (const item of items) {
            let candidate;

            try {
                candidate = collector.normalize(item);
            } catch (error) {
                stats.invalid++;
                if (stats.invalidSamples.length < 5) stats.invalidSamples.push(`normalize threw: ${error.message}`);
                continue;
            }

            if (!candidate) {
                stats.filteredOut++;
                continue;
            }

            const checked = finalizeJob(candidate);

            if (!checked.ok) {
                stats.invalid++;
                if (stats.invalidSamples.length < 5) stats.invalidSamples.push(checked.error);
                continue;
            }

            jobs.push(checked.job);
        }

        stats.normalized = jobs.length;

        // Only trust a "complete listing" if nothing in it failed.
        if (!stats.partialFailures.length && stats.invalid === 0) {
            completeScopes = result.completeScopes || [];
        }
    } catch (error) {
        stats.error = error.message;
    } finally {
        stats.durationMs = Date.now() - started;
    }

    return { stats, jobs, completeScopes };
}

export async function runDiscovery({
    dryRun = true,
    only = null,
    trigger = 'manual',
    collectors = defaultCollectors,
    env = defaultEnv,
    http = createHttpClient(),
    now = new Date(),
    search = undefined
} = {}) {
    const selected = only?.length
        ? collectors.filter(collector => only.includes(collector.name))
        : collectors;

    const execution = dryRun
        ? null
        : await AgentExecution.create({ agent: 'discovery', trigger, params: { only } });

    const sources = [];
    const allJobs = [];
    const completeScopes = [];

    for (const collector of selected) {
        log.info(`Collecting from ${collector.label}`);
        const { stats, jobs, completeScopes: scopes } = await collectFromSource(collector, { http, env, search });

        sources.push(stats);
        allJobs.push(...jobs);
        completeScopes.push(...scopes);

        if (stats.error) {
            log.error(`${collector.label} failed: ${stats.error}`);
            execution?.recordError(new Error(stats.error), { source: collector.label });
        }
    }

    // In-batch dedupe (same job returned by two queries of one source).
    const unique = new Map();
    for (const job of allJobs) {
        const key = batchKey(job);
        if (!unique.has(key)) unique.set(key, job);
    }

    const saved = await saveJobs([...unique.values()], { now, dryRun });
    const expired = await expireJobs({
        completeScopes,
        seenIds: saved.seenIds,
        now,
        staleDays: env.DISCOVERY_STALE_DAYS,
        dryRun
    });

    const enabledSources = sources.filter(source => source.enabled);
    const failedSources = enabledSources.filter(source => source.error);

    const summary = {
        mode: dryRun ? 'DRY RUN (nothing written)' : 'APPLIED',
        sources,
        totals: {
            collected: allJobs.length,
            duplicatesInBatch: allJobs.length - unique.size,
            inserted: saved.inserted,
            updated: saved.updated,
            unchanged: saved.unchanged,
            linkedCrossSource: saved.linkedCrossSource,
            failedToSave: saved.failed
        },
        saveErrors: saved.errors,
        expired
    };

    const status = !enabledSources.length || failedSources.length === enabledSources.length
        ? 'failed'
        : failedSources.length || saved.failed ? 'partial' : 'success';

    summary.status = status;

    if (execution) {
        await execution.finish(status, { totals: summary.totals, expired, sources });
    }

    return summary;
}
