import cron from 'node-cron';
import { z } from 'zod';
import { env as baseEnv } from '../config/env.js';
import { searchConfig } from '../config/sources.js';
import Settings from '../models/Settings.js';

/*
 * Effective settings = .env defaults overridden by what the user saved on
 * the Settings page. Agents receive them as an env-shaped object (envFor),
 * so no agent needs to know where a value came from.
 */

const RECOMMENDATION_CHOICES = ['Strong Match', 'Possible Match', 'Stretch Role'];

const cronExpr = z.string().trim().refine(value => cron.validate(value), 'Invalid schedule (cron expression)');
const listOf = max => z.array(z.string().trim().min(1).max(60)).min(1).max(max);

export const SettingsUpdateSchema = z.object({
    outreach: z.object({
        mode: z.enum(['draft', 'auto']).optional(),
        dailyCap: z.number().int().min(0).max(50).optional(),
        sendWindow: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM-HH:MM').optional(),
        minScore: z.number().min(0).max(100).optional(),
        recommendations: z.array(z.enum(RECOMMENDATION_CHOICES)).min(1).optional(),
        followUpDays: z.number().int().min(2).max(30).optional(),
        companyCooldownDays: z.number().int().min(1).max(365).optional()
    }).strict().optional(),
    search: z.object({
        keywords: listOf(10).optional(),
        locations: listOf(10).optional(),
        maxDaysOld: z.number().int().min(1).max(60).optional()
    }).strict().optional(),
    llm: z.object({
        maxCallsPerRun: z.number().int().min(0).max(2000).optional()
    }).strict().optional(),
    watch: z.object({
        enabled: z.boolean().optional(),
        notifyDesktop: z.boolean().optional(),
        notifyEmail: z.boolean().optional()
    }).strict().optional(),
    scheduler: z.object({
        enabled: z.boolean().optional(),
        discovery: cronExpr.optional(),
        analysis: cronExpr.optional(),
        outreach: cronExpr.optional(),
        replies: cronExpr.optional()
    }).strict().optional()
}).strict();

export function defaultsFrom(env = baseEnv) {
    return {
        outreach: {
            mode: env.OUTREACH_MODE,
            dailyCap: env.OUTREACH_DAILY_CAP,
            sendWindow: env.OUTREACH_SEND_WINDOW,
            minScore: env.OUTREACH_MIN_SCORE,
            recommendations: env.OUTREACH_RECOMMENDATIONS.split(',').map(value => value.trim()).filter(Boolean),
            followUpDays: env.OUTREACH_FOLLOW_UP_DAYS,
            companyCooldownDays: env.OUTREACH_COMPANY_COOLDOWN_DAYS
        },
        search: {
            keywords: searchConfig.keywords,
            locations: searchConfig.locations,
            maxDaysOld: searchConfig.maxDaysOld
        },
        llm: { maxCallsPerRun: env.LLM_MAX_CALLS_PER_RUN },
        // Hourly: find + score new jobs, draft HR emails for matches, notify right away.
        watch: { enabled: true, notifyDesktop: true, notifyEmail: true },
        scheduler: {
            enabled: env.SCHEDULER_ENABLED,
            discovery: env.CRON_DISCOVERY,
            analysis: env.CRON_ANALYSIS,
            outreach: env.CRON_OUTREACH,
            replies: env.CRON_REPLY_SYNC
        }
    };
}

function merge(defaults, saved = {}) {
    const result = {};
    for (const [section, values] of Object.entries(defaults)) {
        result[section] = { ...values };
        for (const [key, value] of Object.entries(saved?.[section] || {})) {
            if (value !== undefined && value !== null && !(Array.isArray(value) && !value.length)) result[section][key] = value;
        }
    }
    return result;
}

export async function getSettings(env = baseEnv) {
    const saved = await Settings.findOne({ key: 'global' }).lean();
    return merge(defaultsFrom(env), saved || {});
}

export async function updateSettings(patch, env = baseEnv) {
    const parsed = SettingsUpdateSchema.safeParse(patch ?? {});
    if (!parsed.success) {
        const message = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ');
        throw Object.assign(new Error(message), { status: 400 });
    }

    const $set = {};
    for (const [section, values] of Object.entries(parsed.data)) {
        for (const [key, value] of Object.entries(values)) $set[`${section}.${key}`] = value;
    }

    if (Object.keys($set).length) {
        await Settings.updateOne({ key: 'global' }, { $set }, { upsert: true, runValidators: true });
    }

    return getSettings(env);
}

/** The env-shaped object agents already understand, with settings applied. */
export function envFor(settings, env = baseEnv) {
    return {
        ...env,
        OUTREACH_MODE: settings.outreach.mode,
        OUTREACH_DAILY_CAP: settings.outreach.dailyCap,
        OUTREACH_SEND_WINDOW: settings.outreach.sendWindow,
        OUTREACH_MIN_SCORE: settings.outreach.minScore,
        OUTREACH_RECOMMENDATIONS: settings.outreach.recommendations.join(','),
        OUTREACH_FOLLOW_UP_DAYS: settings.outreach.followUpDays,
        OUTREACH_COMPANY_COOLDOWN_DAYS: settings.outreach.companyCooldownDays,
        LLM_MAX_CALLS_PER_RUN: settings.llm.maxCallsPerRun
    };
}

export async function effectiveEnv(env = baseEnv) {
    return envFor(await getSettings(env), env);
}

export function searchFor(settings) {
    return { ...searchConfig, ...settings.search };
}
