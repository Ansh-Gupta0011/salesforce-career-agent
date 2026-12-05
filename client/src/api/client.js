// Fetch wrapper with timeout. All calls go through /api (Vite dev proxy).
// Writes carry the X-Requested-With header the backend's CSRF guard requires.

const DEFAULT_TIMEOUT_MS = 15000;
const CLIENT_HEADER = { 'X-Requested-With': 'career-agent' };

async function request(path, { method = 'GET', body, headers = {}, timeout = DEFAULT_TIMEOUT_MS } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
        const res = await fetch(`/api${path}`, {
            method,
            body,
            headers: method === 'GET' ? headers : { ...CLIENT_HEADER, ...headers },
            signal: controller.signal
        });
        const data = await res.json().catch(() => ({}));
        // Cloud login expired or missing: the app shows the login screen.
        if (res.status === 401 && data.code === 'login_required') window.dispatchEvent(new Event('career-agent:login-required'));

        return { ok: res.ok, status: res.status, body: data };
    } catch (error) {
        return {
            ok: false,
            status: 0,
            body: { message: error.name === 'AbortError' ? 'Request timed out' : 'Backend unreachable — is `npm run dev` running?' }
        };
    } finally {
        clearTimeout(timer);
    }
}

export const apiGet = (path, options) => request(path, options);

export const apiSend = (method, path, payload, options = {}) =>
    request(path, {
        ...options,
        method,
        body: payload === undefined ? undefined : JSON.stringify(payload),
        headers: { 'Content-Type': 'application/json' }
    });

export const apiUploadPdf = (path, file) =>
    request(path, {
        method: 'POST',
        body: file,
        timeout: 60000,
        headers: { 'Content-Type': 'application/pdf', 'X-File-Name': file.name }
    });

export function toQuery(params) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) continue;
        search.set(key, Array.isArray(value) ? value.join(',') : String(value));
    }
    const text = search.toString();
    return text ? `?${text}` : '';
}
