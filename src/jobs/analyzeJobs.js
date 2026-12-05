import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDatabase } from '../config/database.js';
import { runAnalysis } from '../services/analysis/analysisAgent.js';

/*
 *   npm run analyze                    dry run, deterministic only (no LLM cost)
 *   npm run analyze -- --llm           dry run including LLM calls (costs tokens, writes nothing)
 *   npm run analyze -- --apply         write results; uses the LLM if configured
 *   npm run analyze -- --apply --no-llm
 *   --all        re-analyze every job      --limit=N   at most N jobs
 */

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const useLlm = args.includes('--no-llm') ? false : apply || args.includes('--llm');

async function main() {
    await connectDatabase(env.MONGODB_URI);

    try {
        const summary = await runAnalysis({
            dryRun: !apply,
            all: args.includes('--all'),
            limit: Number(args.find(arg => arg.startsWith('--limit='))?.split('=')[1] || 0),
            useLlm
        });

        console.log(`\n=== Analysis ${summary.mode} — status: ${summary.status} ===`);
        console.log({
            analyzed: summary.analyzed,
            failed: summary.failed,
            recommendationChanged: summary.recommendationChanged,
            analyzerVersion: summary.analyzerVersion,
            candidateProfileVersion: summary.candidateProfileVersion
        });
        console.log('LLM:', summary.llm);
        if (!apply && !useLlm && env.LLM_PROVIDER !== 'none') {
            console.log('(LLM skipped in dry run to avoid cost; add --llm to include it)');
        }
        console.log('By recommendation:', summary.byRecommendation);
        console.log('By role:', summary.byRole);
        console.table(summary.topMatches);
        if (summary.errors.length) console.log('Errors:', summary.errors);

        if (summary.status === 'failed') process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(async error => {
    console.error('Analysis failed:', error.message);
    await mongoose.disconnect();
    process.exitCode = 1;
});
