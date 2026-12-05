import { requireLogin, sessionRouter } from './middleware/login.js';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { env } from './config/env.js';
import { databaseStatus } from './config/database.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requireLocalClient } from './middleware/localOnly.js';
import { rateLimit } from './middleware/rateLimit.js';
import jobsRouter from './routes/jobs.js';
import authRouter from './routes/auth.js';
import statsRouter from './routes/stats.js';
import candidateRouter from './routes/candidate.js';
import analysisRouter from './routes/analysis.js';
import outreachRouter from './routes/outreach.js';
import applicationsRouter from './routes/applications.js';
import extensionRouter from './routes/extension.js';
import demoRouter from './routes/demo.js';
import careerRouter from './routes/career.js';
import settingsRouter from './routes/settings.js';
import postsRouter from './routes/posts.js';
import { getSettings } from './services/settings.js';
import { scheduleStatus } from './services/scheduler/scheduler.js';

/*
 * Express app without listen(), so tests can import it directly.
 * With SERVE_CLIENT=true (npm run app) it also serves the built dashboard,
 * so a single process on http://localhost:5050 runs everything.
 */

const CLIENT_DIST = path.resolve(process.cwd(), 'client', 'dist');

export function createApp({ serveClient = process.env.SERVE_CLIENT === 'true' } = {}) {
    const app = express();
    const clientAvailable = serveClient && fs.existsSync(path.join(CLIENT_DIST, 'index.html'));

    app.disable('x-powered-by');
    // Behind a cloud load balancer: real client IPs (rate limits) and https (secure cookies).
    if (env.TRUST_PROXY) app.set('trust proxy', 1);
    app.use(express.json({ limit: '1mb' }));

    app.use((req, res, next) => {
        res.set({
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'no-referrer',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
        });
        next();
    });

    if (!clientAvailable) {
        app.get('/', (req, res) => {
            res.json({ success: true, message: 'Salesforce Career Agent is running!', version: '1.2.0' });
        });
    }

    const health = async (req, res) => {
        const database = databaseStatus();
        const settings = database === 'connected' ? await getSettings().catch(() => null) : null;

        res.status(database === 'connected' ? 200 : 503).json({
            success: database === 'connected',
            database,
            environment: env.NODE_ENV,
            llmProvider: env.LLM_PROVIDER,
            outreachMode: settings?.outreach.mode ?? env.OUTREACH_MODE,
            schedulerEnabled: scheduleStatus().enabled,
            timestamp: new Date().toISOString()
        });
    };

    app.get('/health', health);
    app.get('/api/health', health);

    // Generous for normal use; strict for endpoints that start real work.
    app.use('/api', rateLimit({ windowMs: 60000, max: 600 }));
    const heavy = rateLimit({ windowMs: 60000, max: 10, message: 'Too many runs in a minute; wait a moment' });
    app.use(['/api/settings/runs', '/api/posts/draft', '/api/outreach/run', '/api/outreach/sync', '/api/outreach/preview', '/api/analysis/rescore'], (req, res, next) => (req.method === 'POST' ? heavy(req, res, next) : next()));

    app.use('/api', requireLocalClient);
    app.use('/api/session', sessionRouter());
    app.use('/api', requireLogin());
    app.use('/api/jobs', jobsRouter);
    app.use('/api/auth', authRouter);
    app.use('/api/stats', statsRouter);
    app.use('/api/candidate', candidateRouter);
    app.use('/api/analysis', analysisRouter);
    app.use('/api/outreach', outreachRouter);
    app.use('/api/applications', applicationsRouter);
    app.use('/api/extension', extensionRouter);
    app.use('/api/career', careerRouter);
    app.use('/api/settings', settingsRouter);
    app.use('/api/posts', postsRouter);
    if (env.NODE_ENV !== 'production') app.use('/demo', demoRouter);

    if (clientAvailable) {
        app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
        // Single-page app: any other GET that wants HTML gets index.html.
        app.use((req, res, next) => {
            if (req.method !== 'GET' || req.path.startsWith('/api') || !req.accepts('html')) return next();
            res.sendFile(path.join(CLIENT_DIST, 'index.html'));
        });
    }

    app.use(notFound);
    app.use(errorHandler);

    return app;
}

export default createApp;
