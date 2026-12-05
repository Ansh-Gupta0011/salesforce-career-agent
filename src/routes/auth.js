import express from 'express';
import {
    connectionStatus,
    createAuthUrl,
    disconnect,
    handleOAuthCallback
} from '../integrations/gmail/auth.js';

/*
 * Gmail OAuth connection. The server binds to 127.0.0.1 only.
 *   GET    /api/auth/google/start     -> redirects to Google consent
 *   GET    /api/auth/google/callback  -> stores the encrypted token
 *   GET    /api/auth/google/status
 *   DELETE /api/auth/google           -> revoke + delete token
 */

const router = express.Router();

router.get('/google/start', (req, res, next) => {
    try {
        res.redirect(createAuthUrl());
    } catch (error) {
        next(Object.assign(error, { status: 400 }));
    }
});

router.get('/google/callback', async (req, res, next) => {
    try {
        if (req.query.error) {
            return res.status(400).send(`Google returned: ${String(req.query.error).slice(0, 100)}`);
        }

        const result = await handleOAuthCallback({
            code: String(req.query.code || ''),
            state: String(req.query.state || '')
        });

        res.type('text/plain').send(
            `Gmail connected for ${result.emailAddress} (read, draft, send and label). You can close this tab and return to the dashboard.`
        );
    } catch (error) {
        next(error);
    }
});

router.get('/google/status', async (req, res, next) => {
    try {
        res.json({ success: true, ...(await connectionStatus()) });
    } catch (error) {
        next(error);
    }
});

router.delete('/google', async (req, res, next) => {
    try {
        await disconnect();
        res.json({ success: true, connected: false });
    } catch (error) {
        next(error);
    }
});

export default router;
