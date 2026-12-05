import fs from 'node:fs';
import { env } from '../config/env.js';
import { createLlmClient } from '../ai/llmClient.js';
import { extractJobFacts } from '../ai/extractJobFacts.js';
import { analyzeJob } from '../intelligence/analyzeJob.js';
import { baselineContext } from '../services/analysis/candidateContext.js';
import { LABELS } from '../../test/fixtures/real-jd-labels.js';

/*
 * Measures the configured LLM against the 39 hand-labelled real Salesforce JDs.
 * Costs one LLM call per JD. Writes nothing to the database.
 *
 *   npm run llm:eval                 all labelled JDs
 *   npm run llm:eval -- --limit=10
 *
 * Reports, per JD: label, raw LLM answer, final (verified + merged) answer,
 * and whether the recommendation changed versus deterministic-only.
 */

const limit = Number(process.argv.find(arg => arg.startsWith('--limit='))?.split('=')[1] || 0);

async function main() {
    const llm = createLlmClient(env);

    if (!llm.enabled) {
        console.error(`LLM not available: ${llm.reason}`);
        process.exitCode = 1;
        return;
    }

    const jds = JSON.parse(fs.readFileSync(new URL('../../test/fixtures/real-salesforce-jds.json', import.meta.url)));
    const context = baselineContext();
    const ids = Object.keys(LABELS).slice(0, limit || undefined);

    const rows = [];
    const totals = { raw: 0, final: 0, failures: 0, inputTokens: 0, outputTokens: 0, recommendationChanged: 0 };

    for (const id of ids) {
        const jd = jds.find(item => item.id === id);
        const [expected] = LABELS[id];
        const deterministic = analyzeJob(jd, context);

        try {
            const { facts, meta } = await extractJobFacts(jd, llm);
            const merged = analyzeJob(jd, context, { facts });

            totals.inputTokens += meta.usage?.inputTokens || 0;
            totals.outputTokens += meta.usage?.outputTokens || 0;
            if (facts.experience.overallMinYears === expected) totals.raw++;
            if (merged.experience.overallMinYears === expected) totals.final++;
            if (merged.recommendation !== deterministic.recommendation) totals.recommendationChanged++;

            rows.push({
                id,
                label: expected,
                llmRaw: facts.experience.overallMinYears,
                final: merged.experience.overallMinYears,
                agreement: merged.llm.experienceAgreement,
                llmRole: facts.roleCategory,
                recommendation: merged.recommendation,
                deterministicRec: deterministic.recommendation
            });
        } catch (error) {
            totals.failures++;
            rows.push({ id, label: expected, error: error.message.slice(0, 160) });
        }
    }

    console.table(rows);
    console.log({
        provider: llm.provider,
        model: llm.model,
        evaluated: ids.length,
        rawLlmAccuracy: `${totals.raw}/${ids.length}`,
        finalAccuracy: `${totals.final}/${ids.length}`,
        recommendationChangedVsDeterministic: totals.recommendationChanged,
        failures: totals.failures,
        inputTokens: totals.inputTokens,
        outputTokens: totals.outputTokens
    });
}

main().catch(error => {
    console.error('Evaluation failed:', error.message);
    process.exitCode = 1;
});
