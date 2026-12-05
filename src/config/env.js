import 'dotenv/config';
import { z } from 'zod';

/*
 * Central, validated configuration.
 * Every module reads settings from here instead of process.env,
 * so a missing or malformed variable fails fast at startup.
 */

const optionalString = z
    .string()
    .trim()
    .optional()
    .transform(value => (value ? value : undefined));

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5050),
    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    TZ: z.string().default('Asia/Kolkata'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

    // AI layer (Phase 4) — provider stays swappable.
    LLM_PROVIDER: z.enum(['none', 'openai', 'anthropic', 'gemini']).default('none'),
    LLM_API_KEY: optionalString,
    LLM_MODEL: optionalString,
    // Cost guard: maximum LLM calls in one analysis run (cached jobs don't count).
    LLM_MAX_CALLS_PER_RUN: z.coerce.number().int().min(0).max(2000).default(50),
    LLM_TIMEOUT_MS: z.coerce.number().int().min(5000).max(600000).default(180000),
    // Reasoning effort for models that support it (Gemini thinkingLevel). Extraction needs little.
    LLM_THINKING_LEVEL: z.enum(['low', 'medium', 'high']).default('low'),

    // Job sources (Phase 2)
    ADZUNA_APP_ID: optionalString,
    ADZUNA_APP_KEY: optionalString,
    JOOBLE_API_KEY: optionalString,

    // Discovery (Phase 2)
    DISCOVERY_STALE_DAYS: z.coerce.number().int().min(1).default(30),
    GMAIL_ALERT_LOOKBACK_DAYS: z.coerce.number().int().min(1).max(30).default(3),

    // Gmail (alerts in Phase 2, outreach in Phase 6) — OAuth only, never a password.
    // 64 hex chars; encrypts the stored OAuth token at rest.
    TOKEN_ENCRYPTION_KEY: z
        .string()
        .regex(/^[a-f0-9]{64}$/i, 'Must be 64 hex characters')
        .optional()
        .or(z.literal('').transform(() => undefined)),
    // Pairing key shared with the Chrome extension (npm run extension:setup).
    EXTENSION_TOKEN: z
        .string()
        .regex(/^[a-f0-9]{64}$/i, 'Must be 64 hex characters')
        .optional()
        .or(z.literal('').transform(() => undefined)),
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    GOOGLE_REDIRECT_URI: optionalString,
    GMAIL_LABEL_NAME: z.string().default('Apply in Companies'),
    OUTREACH_MODE: z.enum(['draft', 'auto']).default('draft'),
    OUTREACH_DAILY_CAP: z.coerce.number().int().min(0).max(50).default(10),
    OUTREACH_SEND_WINDOW: z
        .string()
        .regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/, 'Use HH:MM-HH:MM')
        .default('10:00-13:00'),
    OUTREACH_COMPANY_COOLDOWN_DAYS: z.coerce.number().int().min(1).default(60),
    OUTREACH_BOUNCE_KILL_SWITCH: z.coerce.number().int().min(1).default(2),
    // Which jobs qualify for an HR email.
    OUTREACH_RECOMMENDATIONS: z.string().default('Strong Match,Possible Match'),
    OUTREACH_MIN_SCORE: z.coerce.number().min(0).max(100).default(70),
    OUTREACH_FOLLOW_UP_DAYS: z.coerce.number().int().min(2).max(30).default(7),
    // Random pause between auto-sent emails (minutes).
    OUTREACH_GAP_MINUTES: z.string().regex(/^\d+-\d+$/, 'Use MIN-MAX').default('3-8'),
    // Paid email-finder lookups (Hunter) allowed per run; protects free-tier quota.
    CONTACT_LOOKUPS_PER_RUN: z.coerce.number().int().min(0).max(100).default(5),

    // HR contact resolver (Phase 6)
    HUNTER_API_KEY: optionalString,
    ZEROBOUNCE_API_KEY: optionalString,

    // Candidate CV
    CV_PATH: optionalString,

    // Scheduler (Phase 8) — cron expressions in TZ
    CRON_DISCOVERY: z.string().default('0 7 * * *'),
    CRON_ANALYSIS: z.string().default('0 8 * * *'),
    CRON_OUTREACH: z.string().default('30 10 * * 1-5'),
    CRON_REPLY_SYNC: z.string().default('0 18 * * *'),
    SCHEDULER_ENABLED: z
        .enum(['true', 'false'])
        .default('false')
        .transform(value => value === 'true'),

    // Cloud deployment. On a Mac none of these are needed.
    HOST: z.string().default('127.0.0.1'),
    // Public address of the deployed app, e.g. https://career-agent.onrender.com
    APP_URL: optionalString,
    // Dashboard login. Required in production; optional (off) locally.
    APP_PASSWORD: optionalString,
    SESSION_SECRET: optionalString,
    // Where the CV and Gmail login are kept: local files, or the database (cloud disks are wiped on restart).
    STORAGE: z.enum(['disk', 'mongo']).default('disk'),
    TRUST_PROXY: z.enum(['true', 'false']).default('false').transform(value => value === 'true')
}).superRefine((value, ctx) => {
    if (value.NODE_ENV !== 'production') return;
    if (!value.APP_PASSWORD || value.APP_PASSWORD.length < 10) {
        ctx.addIssue({ code: 'custom', path: ['APP_PASSWORD'], message: 'Set a dashboard password of at least 10 characters in production' });
    }
    if (!value.SESSION_SECRET || value.SESSION_SECRET.length < 32) {
        ctx.addIssue({ code: 'custom', path: ['SESSION_SECRET'], message: 'Set SESSION_SECRET (at least 32 random characters) in production' });
    }
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
    const problems = parsed.error.issues
        .map(issue => `  - ${issue.path.join('.')}: ${issue.message}`)
        .join('\n');

    console.error(`Invalid environment configuration:\n${problems}`);
    process.exit(1);
}

export const env = Object.freeze(parsed.data);

export default env;
