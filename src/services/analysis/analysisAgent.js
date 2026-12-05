import { env as defaultEnv } from '../../config/env.js';
import { extractJobFacts } from '../../ai/extractJobFacts.js';
import { createLlmClient } from '../../ai/llmClient.js';
import { PROMPT_VERSION } from '../../ai/prompts/jobAnalysis.js';
import { validateJobFacts } from '../../ai/schema.js';
import { hashText } from '../../collectors/normalize.js';
import { ANALYZER_VERSION, analyzeJob } from '../../intelligence/analyzeJob.js';
import { salesforceSignals } from '../../intelligence/classify.js';
import AgentExecution from '../../models/AgentExecution.js';
import Job from '../../models/Job.js';
import { createLogger } from '../../utils/logger.js';
import { loadCandidateContext } from './candidateContext.js';

/*
 * Agents 2–4 runner.
 *
 * Analyzes jobs that are new/changed, were scored by an older analyzer, or
 * against an older candidate profile. When an LLM is configured, eligible
 * jobs also get an evidence-backed LLM extraction (cached per description +
 * prompt version, capped per run), verified and merged deterministically.
 *
 * Dry run (default) computes everything and writes nothing.
 */

const log = createLogger('analysis');

// Title-based verdicts the LLM can never overturn: don't pay for a call.
const FINAL_ROLES = new Set(['Salesforce Architect', 'Salesforce Manager', 'Salesforce Customer Success']);

export function llmEligibility(job, deterministic) {
    if ((job.description || '').length < 150) return { eligible: false, reason: 'description too short' };
    if (FINAL_ROLES.has(deterministic.roleCategory)) return { eligible: false, reason: `title is ${deterministic.roleCategory}` };
    if (!deterministic.isSalesforceRelevant && salesforceSignals(job.description) === 0) {
        return { eligible: false, reason: 'no Salesforce platform signals' };
    }
    return { eligible: true };
}

export function cachedFacts(job) {
    const cache = job.llmAnalysis;

    if (!cache?.facts || cache.promptVersion !== PROMPT_VERSION || cache.descriptionHash !== hashText(job.description || '')) {
        return null;
    }

    try {
        return validateJobFacts(cache.facts);
    } catch {
        return null;
    }
}

export function toJobUpdate(analysis, now = new Date(), { llmStatus } = {}) {
    return {
        matchScore: analysis.score,
        recommendation: analysis.recommendation,
        needsAnalysis: false,
        requiredExperience: {
            overallMinYears: analysis.experience.overallMinYears,
            overallMaxYears: analysis.experience.overallMaxYears,
            salesforceMinYears: analysis.experience.salesforceMinYears,
            confidence: analysis.experience.confidence,
            evidence: analysis.experience.evidence?.slice(0, 1000),
            otherRequirements: analysis.experience.statements.slice(0, 20).map(statement => ({
                kind: statement.kind,
                minYears: statement.minYears,
                maxYears: statement.maxYears,
                required: statement.required,
                section: statement.section,
                evidence: statement.evidence
            }))
        },
        skills: {
            mandatory: analysis.skills.mandatory,
            preferred: analysis.skills.preferred,
            optional: analysis.skills.optional,
            mentioned: analysis.skills.mentioned
        },
        analysis: {
            roleCategory: analysis.roleCategory,
            seniority: analysis.seniority,
            isSalesforceRelevant: analysis.isSalesforceRelevant,
            isDevelopmentRole: analysis.isDevelopmentRole,
            matchedMandatorySkills: analysis.matchedMandatorySkills,
            matchedPreferredSkills: analysis.matchedPreferredSkills,
            missingMandatorySkills: analysis.missingMandatorySkills,
            missingPreferredSkills: analysis.missingPreferredSkills,
            breakdown: analysis.breakdown,
            hardRuleTriggered: analysis.hardRuleTriggered || undefined,
            experienceBand: analysis.experience.band,
            reasons: analysis.reasons,
            explanation: analysis.explanation,
            llmUsed: Boolean(analysis.llm?.used),
            llmStatus: llmStatus || (analysis.llm?.used ? 'used' : 'disabled'),
            llm: analysis.llm?.used
                ? {
                    experienceAgreement: analysis.llm.experienceAgreement,
                    roleAgreement: analysis.llm.roleAgreement,
                    skillChanges: analysis.llm.skillChanges,
                    rejectedClaims: analysis.llm.rejectedClaims,
                    notes: analysis.llm.notes
                }
                : undefined,
            redFlags: analysis.redFlags?.length ? analysis.redFlags : undefined,
            responsibilitiesSummary: analysis.responsibilitiesSummary || undefined,
            analyzerVersion: analysis.analyzerVersion,
            candidateProfileVersion: analysis.candidateProfileVersion,
            analyzedAt: now
        }
    };
}

export function staleFilter(profileVersion, { llmEnabled = false } = {}) {
    const conditions = [
        { needsAnalysis: { $ne: false } },
        { 'analysis.analyzerVersion': { $ne: ANALYZER_VERSION } },
        { 'analysis.candidateProfileVersion': { $ne: profileVersion } }
    ];

    if (llmEnabled) {
        // Retry jobs the LLM hasn't covered yet (or that failed / hit the budget).
        conditions.push({ 'analysis.llmStatus': { $in: [null, 'disabled', 'failed', 'skipped_budget'] } });
        conditions.push({ 'analysis.llmStatus': 'used', 'llmAnalysis.promptVersion': { $ne: PROMPT_VERSION } });
    }

    return { $or: conditions };
}

export async function runAnalysis({
    dryRun = true,
    all = false,
    limit = 0,
    trigger = 'manual',
    now = new Date(),
    useLlm = true,
    llm = null,
    env = defaultEnv
} = {}) {
    const context = await loadCandidateContext();
    const profileVersion = context.candidate.profileVersion ?? 0;

    const llmClient = !useLlm
        ? { enabled: false, reason: 'LLM disabled for this run' }
        : llm || createLlmClient(env);
    const maxCalls = env.LLM_MAX_CALLS_PER_RUN ?? 50;

    const filter = all ? {} : staleFilter(profileVersion, { llmEnabled: llmClient.enabled });
    const execution = dryRun ? null : await AgentExecution.create({ agent: 'analyzer', trigger, params: { all, limit, llm: llmClient.enabled } });

    const summary = {
        mode: dryRun ? 'DRY RUN (nothing written)' : 'APPLIED',
        candidateProfileVersion: profileVersion,
        analyzerVersion: ANALYZER_VERSION,
        llm: {
            enabled: llmClient.enabled,
            reason: llmClient.reason,
            provider: llmClient.provider,
            model: llmClient.model,
            calls: 0,
            cacheHits: 0,
            failures: 0,
            skippedIneligible: 0,
            skippedBudget: 0,
            inputTokens: 0,
            outputTokens: 0,
            experienceDisagreements: 0,
            rejectedClaims: 0
        },
        analyzed: 0,
        failed: 0,
        recommendationChanged: 0,
        byRecommendation: {},
        byRole: {},
        topMatches: [],
        errors: []
    };

    const cursor = Job.find(filter).sort({ postedAt: -1 }).limit(limit || 0).cursor();

    for await (const job of cursor) {
        try {
            const jobData = job.toObject();
            const deterministic = analyzeJob(jobData, context);

            let analysis = deterministic;
            let llmStatus = 'disabled';
            let llmCacheUpdate = null;

            if (llmClient.enabled) {
                const eligibility = llmEligibility(jobData, deterministic);
                let facts = eligibility.eligible ? cachedFacts(jobData) : null;

                if (!eligibility.eligible) {
                    llmStatus = 'skipped_ineligible';
                    summary.llm.skippedIneligible++;
                } else if (facts) {
                    summary.llm.cacheHits++;
                } else if (summary.llm.calls >= maxCalls) {
                    llmStatus = 'skipped_budget';
                    summary.llm.skippedBudget++;
                } else {
                    summary.llm.calls++;

                    try {
                        const extracted = await extractJobFacts(jobData, llmClient);
                        facts = extracted.facts;
                        summary.llm.inputTokens += extracted.meta.usage?.inputTokens || 0;
                        summary.llm.outputTokens += extracted.meta.usage?.outputTokens || 0;

                        llmCacheUpdate = {
                            provider: extracted.meta.provider,
                            model: extracted.meta.model,
                            promptVersion: extracted.meta.promptVersion,
                            descriptionHash: hashText(jobData.description || ''),
                            extractedAt: now,
                            facts,
                            usage: extracted.meta.usage,
                            durationMs: extracted.meta.durationMs
                        };
                    } catch (error) {
                        // Fall back to the deterministic result; never block analysis on the LLM.
                        llmStatus = 'failed';
                        summary.llm.failures++;
                        llmCacheUpdate = { ...(jobData.llmAnalysis || {}), error: error.message.slice(0, 500), errorAt: now };
                        if (summary.errors.length < 10) summary.errors.push(`LLM ${job.title}: ${error.message}`);
                    }
                }

                if (facts) {
                    analysis = analyzeJob(jobData, context, { facts });
                    llmStatus = 'used';
                    if (!['agree', 'det_only'].includes(analysis.llm.experienceAgreement)) summary.llm.experienceDisagreements++;
                    summary.llm.rejectedClaims += analysis.llm.rejectedClaims;
                }
            }

            const update = toJobUpdate(analysis, now, { llmStatus });

            if (analysis.contactEmails?.length) {
                update.contactEmails = [...new Set([...(jobData.contactEmails || []), ...analysis.contactEmails])];
            }
            if (llmCacheUpdate) {
                update.llmAnalysis = llmCacheUpdate;
            }

            if (job.recommendation && job.recommendation !== 'Pending' && job.recommendation !== analysis.recommendation) {
                summary.recommendationChanged++;
            }

            if (!dryRun) {
                await Job.updateOne({ _id: job._id }, { $set: update }, { runValidators: true });
            }

            summary.analyzed++;
            summary.byRecommendation[analysis.recommendation] = (summary.byRecommendation[analysis.recommendation] || 0) + 1;
            summary.byRole[analysis.roleCategory] = (summary.byRole[analysis.roleCategory] || 0) + 1;
            summary.topMatches.push({
                score: analysis.score,
                recommendation: analysis.recommendation,
                title: job.title,
                company: job.company,
                requiredYears: analysis.experience.overallMinYears,
                llm: llmStatus
            });
        } catch (error) {
            summary.failed++;
            if (summary.errors.length < 10) summary.errors.push(`${job._id} ${job.title}: ${error.message}`);
            execution?.recordError(error, { jobId: String(job._id) });
        }
    }

    const order = ['Strong Match', 'Possible Match', 'Stretch Role', 'Low Match', 'Not Suitable'];
    summary.topMatches = summary.topMatches
        .sort((a, b) => order.indexOf(a.recommendation) - order.indexOf(b.recommendation) || b.score - a.score)
        .slice(0, 10);

    const status = summary.failed === 0 ? 'success' : summary.analyzed ? 'partial' : 'failed';
    summary.status = status;

    if (execution) {
        await execution.finish(status, {
            analyzed: summary.analyzed,
            failed: summary.failed,
            byRecommendation: summary.byRecommendation,
            llm: summary.llm
        });
    }

    log.info(`Analysis ${summary.mode}: ${summary.analyzed} jobs, ${summary.llm.calls} LLM calls`);
    return summary;
}
