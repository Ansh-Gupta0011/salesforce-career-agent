import express from 'express';
import { env } from '../config/env.js';
import { connectionStatus } from '../integrations/gmail/auth.js';
import { getGmailClient } from '../integrations/gmail/gmailClient.js';
import { createContactResolver } from '../services/contacts/contactResolver.js';
import { draftFromPost, parseInput, previewPost } from '../services/posts/postOutreach.js';
import { effectiveEnv } from '../services/settings.js';
import { createHttpClient } from '../utils/http.js';

/*
 * Apply from a hiring post (dashboard + Chrome extension).
 *   POST /api/posts/preview  { url?, text?, title?, company?, email? }   -> what was found; writes nothing
 *   POST /api/posts/draft    { url?, text?, title?, company?, email, recruiterName? } -> one Gmail draft
 * Sending the draft is a separate, explicit step: POST /api/outreach/:id/send
 */

const router = express.Router();
const http = () => createHttpClient({ minIntervalMs: 500, timeout: 15000 });

router.post('/preview', async (req, res, next) => {
    try {
        res.json({ success: true, preview: await previewPost(parseInput(req.body), { http: http() }) });
    } catch (error) {
        next(error);
    }
});

router.post('/draft', async (req, res, next) => {
    try {
        const input = parseInput(req.body);
        const cfg = await effectiveEnv(env);
        const status = await connectionStatus().catch(() => ({ connected: false }));
        const gmail = status.connected ? await getGmailClient().catch(() => null) : null;

        const result = await draftFromPost(input, {
            http: http(),
            gmail,
            gmailStatus: status,
            env: cfg,
            resolver: createContactResolver({ http: http(), env: cfg })
        });

        const ok = result.status === 'drafted' || result.status === 'exists';
        res.status(ok ? 200 : 409).json({ success: ok, result, message: result.message });
    } catch (error) {
        next(error);
    }
});

export default router;
