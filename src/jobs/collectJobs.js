import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDatabase } from '../config/database.js';
import { runDiscovery } from '../services/discovery/discoveryAgent.js';

/*
 * Run the Job Discovery Agent from the command line.
 *
 *   npm run collect                         dry run, all enabled sources
 *   npm run collect -- --source=salesforce  dry run, one source
 *   npm run collect -- --apply              write to the database
 *
 * Scoring is NOT done here any more: new/changed jobs are flagged
 * needsAnalysis=true and scored by the analyzer (Phase 3).
 */

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const only = args
    .find(arg => arg.startsWith('--source='))
    ?.split('=')[1]
    ?.split(',')
    .map(value => value.trim())
    .filter(Boolean);

async function main() {
    await connectDatabase(env.MONGODB_URI);

    try {
        const summary = await runDiscovery({ dryRun: !apply, only, trigger: 'manual' });

        console.log(`\n=== Discovery ${summary.mode} — status: ${summary.status} ===`);
        console.table(summary.sources.map(source => ({
            source: source.source,
            enabled: source.enabled,
            fetched: source.fetched,
            kept: source.normalized,
            filtered: source.filteredOut,
            invalid: source.invalid,
            error: source.error || source.reason || '',
            ms: source.durationMs
        })));
        console.log('Totals:', summary.totals);
        console.log('Expired:', summary.expired);

        for (const source of summary.sources) {
            if (source.invalidSamples.length) console.log(`Invalid samples (${source.source}):`, source.invalidSamples);
            if (source.partialFailures.length) console.log(`Partial failures (${source.source}):`, source.partialFailures);
        }

        if (summary.saveErrors.length) console.log('Save errors:', summary.saveErrors);

        if (summary.status === 'failed') process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(async error => {
    console.error('Job collection failed:', error.message);
    await mongoose.disconnect();
    process.exitCode = 1;
});
