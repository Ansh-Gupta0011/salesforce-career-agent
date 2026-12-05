import { JOB_FACTS_JSON_SCHEMA, validateJobFacts } from './schema.js';
import { PROMPT_VERSION, SYSTEM_PROMPT, buildUserPrompt } from './prompts/jobAnalysis.js';

/*
 * Agent 2 (LLM part): extract structured, evidence-backed facts from one job.
 * Only job data is sent to the provider — never the candidate's CV or profile.
 */

export async function extractJobFacts(job, llm) {
    if (!llm?.enabled) {
        throw new Error('LLM is not enabled');
    }

    const started = Date.now();

    const { data, usage } = await llm.generateJson({
        system: SYSTEM_PROMPT,
        user: buildUserPrompt(job),
        schema: JOB_FACTS_JSON_SCHEMA,
        schemaName: 'record_job_facts'
    });

    return {
        facts: validateJobFacts(data),
        meta: {
            provider: llm.provider,
            model: llm.model,
            promptVersion: PROMPT_VERSION,
            usage,
            durationMs: Date.now() - started
        }
    };
}
