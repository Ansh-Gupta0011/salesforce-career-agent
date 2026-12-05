import crypto from 'node:crypto';

/*
 * CSRF guard for the localhost API.
 *
 * The server binds to 127.0.0.1, but a web page open in the user's browser
 * could still send "simple" cross-site requests to it. For every state-changing
 * request we require:
 *   1. the custom header X-Requested-With: career-agent — a cross-origin page
 *      cannot add it without a CORS preflight, which this API never approves;
 *   2. an Origin (when the browser sends one) that is the local dashboard, or
 *      the Career Agent Chrome extension presenting the pairing key.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

export const CLIENT_HEADER = 'x-requested-with';
export const CLIENT_HEADER_VALUE = 'career-agent';
export const EXTENSION_HEADER = 'x-extension-token';

export function hasValidExtensionToken(req, expected = process.env.EXTENSION_TOKEN) {
    const provided = req.get(EXTENSION_HEADER) || '';
    if (!expected || provided.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

/** The deployed dashboard's own address (APP_URL), when hosted in the cloud. */
export function isAppOrigin(origin, appUrl = process.env.APP_URL) {
    if (!appUrl) return false;
    try {
        return new URL(appUrl).origin === origin;
    } catch {
        return false;
    }
}

export function requireLocalClient(req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();

    const origin = req.get('origin');
    const extension = origin && EXTENSION_ORIGIN.test(origin);

    if (origin && !LOCAL_ORIGIN.test(origin) && !isAppOrigin(origin) && !(extension && hasValidExtensionToken(req))) {
        return res.status(403).json({ success: false, message: 'Cross-origin requests are not allowed' });
    }

    if (req.get(CLIENT_HEADER) !== CLIENT_HEADER_VALUE) {
        return res.status(403).json({ success: false, message: `Missing ${CLIENT_HEADER} header` });
    }

    next();
}

/** Every /api/extension route needs the pairing key (reads included: they return personal data). */
export function requireExtensionToken(req, res, next) {
    if (!process.env.EXTENSION_TOKEN) {
        return res.status(503).json({ success: false, message: 'Extension not set up. Run: npm run extension:setup' });
    }
    if (!hasValidExtensionToken(req)) {
        return res.status(401).json({ success: false, message: 'Invalid or missing extension pairing key' });
    }
    next();
}
