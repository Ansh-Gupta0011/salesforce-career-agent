import { z } from 'zod';
import { EMPLOYMENT_TYPES, ROLE_CATEGORIES, SENIORITY_LEVELS, WORK_MODES } from '../models/constants.js';

/*
 * Structured output contract for LLM job analysis.
 *
 * JOB_FACTS_JSON_SCHEMA is written to satisfy the strictest provider rules
 * (OpenAI strict mode: every property required, additionalProperties false,
 * nullable via type arrays). The same schema is used as the Anthropic tool
 * input schema and embedded in the Gemini prompt.
 *
 * JobFactsSchema (zod) re-validates whatever any provider returns.
 */

const SKILL_LEVELS = ['mandatory', 'preferred', 'optional', 'mentioned'];
const LLM_CONFIDENCE = ['High', 'Medium', 'Low'];

const nullableNumber = { type: ['number', 'null'] };
const nullableString = { type: ['string', 'null'] };

export const JOB_FACTS_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: [
        'roleCategory', 'seniority', 'isSalesforceDevelopmentRole', 'experience',
        'requiresPeopleManagement', 'peopleManagementEvidence', 'skills', 'workMode',
        'employmentType', 'salaryLpa', 'contactEmails', 'responsibilitiesSummary', 'redFlags'
    ],
    properties: {
        roleCategory: { type: 'string', enum: ROLE_CATEGORIES },
        seniority: { type: 'string', enum: SENIORITY_LEVELS },
        isSalesforceDevelopmentRole: { type: 'boolean' },
        experience: {
            type: 'object',
            additionalProperties: false,
            required: ['overallMinYears', 'overallMaxYears', 'salesforceMinYears', 'confidence', 'evidence'],
            properties: {
                overallMinYears: nullableNumber,
                overallMaxYears: nullableNumber,
                salesforceMinYears: nullableNumber,
                confidence: { type: 'string', enum: LLM_CONFIDENCE },
                evidence: nullableString
            }
        },
        requiresPeopleManagement: { type: 'boolean' },
        peopleManagementEvidence: nullableString,
        skills: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'level', 'evidence'],
                properties: {
                    name: { type: 'string' },
                    level: { type: 'string', enum: SKILL_LEVELS },
                    evidence: { type: 'string' }
                }
            }
        },
        workMode: { type: 'string', enum: WORK_MODES },
        employmentType: { type: 'string', enum: EMPLOYMENT_TYPES },
        salaryLpa: {
            type: 'object',
            additionalProperties: false,
            required: ['min', 'max'],
            properties: { min: nullableNumber, max: nullableNumber }
        },
        contactEmails: { type: 'array', items: { type: 'string' } },
        responsibilitiesSummary: { type: 'string' },
        redFlags: { type: 'array', items: { type: 'string' } }
    }
};

const years = z.number().min(0).max(40).nullable();

export const JobFactsSchema = z.object({
    roleCategory: z.enum(ROLE_CATEGORIES),
    seniority: z.enum(SENIORITY_LEVELS),
    isSalesforceDevelopmentRole: z.boolean(),
    experience: z.object({
        overallMinYears: years,
        overallMaxYears: years,
        salesforceMinYears: years,
        confidence: z.enum(LLM_CONFIDENCE),
        evidence: z.string().max(1000).nullable()
    }),
    requiresPeopleManagement: z.boolean(),
    peopleManagementEvidence: z.string().max(1000).nullable(),
    skills: z
        .array(z.object({
            name: z.string().trim().min(1).max(80),
            level: z.enum(SKILL_LEVELS),
            evidence: z.string().max(1000)
        }))
        .max(60)
        .transform(items => items.slice(0, 40)),
    workMode: z.enum(WORK_MODES),
    employmentType: z.enum(EMPLOYMENT_TYPES),
    salaryLpa: z.object({ min: z.number().min(0).nullable(), max: z.number().min(0).nullable() }),
    contactEmails: z.array(z.string()).max(20),
    responsibilitiesSummary: z.string().max(1500),
    redFlags: z.array(z.string().max(300)).max(10)
});

export function validateJobFacts(data) {
    const parsed = JobFactsSchema.safeParse(data);

    if (!parsed.success) {
        const detail = parsed.error.issues
            .slice(0, 5)
            .map(issue => `${issue.path.join('.')}: ${issue.message}`)
            .join('; ');
        throw new Error(`LLM output failed schema validation: ${detail}`);
    }

    return parsed.data;
}
