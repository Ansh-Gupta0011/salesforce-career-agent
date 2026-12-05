import crypto from 'node:crypto';
import express from 'express';
import { env } from '../config/env.js';
import { hasValidExtensionToken } from './localOnly.js';
import { rateLimit } from './rateLimit.js';

/*
 * Dashboard login for cloud hosting (one user, one password).
 *
 * Off when APP_PASSWORD is not set (the Mac setup: the server only listens on
 * 127.0.0.1). In production APP_PASSWORD and SESSION_SECRET are required (env.js).
 * The session is a signed, httpOnly cookie: "<expiry>.<hmac>" — no server state.
 * The Chrome extension authenticates with its pairing key instead.
 */

const COOKIE = 'ca_session';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const loginEnabled = (config = env) => Boolean(config.APP_PASSWORD);

function sign(value, secret) {
    return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function safeEqual(a, b) {
    const left = crypto.createHash('sha256').update(String(a)).digest();
    const right = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(left, right);
}

export function createSession(now = Date.now(), config = env) {
    const expires = String(now + MAX_AGE_MS);
    return `${expires}.${sign(expires, config.SESSION_SECRET)}`;
}

export function validSession(token, now = Date.now(), config = env) {
    const [expires, mac] = String(token || '').split('.');
    if (!expires || !mac || !/^\d+$/.test(expires) || Number(expires) < now) return false;
    return safeEqual(mac, sign(expires, config.SESSION_SECRET));
}

function readCookie(req, name) {
    const header = req.get('cookie') || '';
    for (const part of header.split(';')) {
        const [key, ...rest] = part.trim().split('=');
        if (key === name) return decodeURIComponent(rest.join('='));
    }
    return null;
}

const cookieOptions = config => ({
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    path: '/',
    maxAge: MAX_AGE_MS
});

export function isLoggedIn(req, config = env) {
    return !loginEnabled(config) || validSession(readCookie(req, COOKIE), Date.now(), config);
}

/** Everything under /api needs a login, except the routes in OPEN and the extension (pairing key). */
const OPEN = new Set(['/health', '/session/status', '/session/login']);

export function requireLogin(config = env) {
    return (req, res, next) => {
        if (!loginEnabled(config) || OPEN.has(req.path)) return next();
        if (req.path.startsWith('/extension') || hasValidExtensionToken(req)) return next();
        if (isLoggedIn(req, config)) return next();
        res.status(401).json({ success: false, code: 'login_required', message: 'Please log in' });
    };
}

export function sessionRouter(config = env) {
    const router = express.Router();
    const attempts = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: 'Too many login attempts; wait 15 minutes' });

    router.get('/status', (req, res) => {
        res.json({ success: true, loginRequired: loginEnabled(config), loggedIn: isLoggedIn(req, config) });
    });

    router.post('/login', attempts, (req, res) => {
        if (!loginEnabled(config)) return res.json({ success: true, loggedIn: true });
        if (!safeEqual(req.body?.password ?? '', config.APP_PASSWORD)) {
            return res.status(401).json({ success: false, message: 'Wrong password' });
        }
        res.cookie(COOKIE, createSession(Date.now(), config), cookieOptions(config));
        res.json({ success: true, loggedIn: true });
    });

    router.post('/logout', (req, res) => {
        res.clearCookie(COOKIE, { ...cookieOptions(config), maxAge: undefined });
        res.json({ success: true, loggedIn: false });
    });

    return router;
}
