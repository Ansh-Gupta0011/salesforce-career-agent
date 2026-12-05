/*
 * Small in-memory fixed-window rate limiter (single local process, so no
 * shared store is needed). Protects against runaway loops in the UI or a
 * misbehaving local script hammering expensive endpoints.
 */

export function rateLimit({ windowMs = 60000, max = 300, key = req => req.ip, message = 'Too many requests, slow down' } = {}) {
    const hits = new Map();

    return function limiter(req, res, next) {
        const now = Date.now();
        const id = key(req);
        let entry = hits.get(id);

        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(id, entry);
        }

        entry.count++;
        res.set('RateLimit-Remaining', String(Math.max(0, max - entry.count)));

        if (entry.count > max) {
            res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
            return res.status(429).json({ success: false, message });
        }

        if (hits.size > 5000) {
            for (const [hitKey, value] of hits) if (value.resetAt <= now) hits.delete(hitKey);
        }

        next();
    };
}
