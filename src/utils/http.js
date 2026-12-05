import axios from 'axios';

/*
 * HTTP client for collectors:
 * - request timeout
 * - per-host minimum interval (polite rate limiting)
 * - limited retries with exponential backoff on 429 / 5xx / network errors,
 *   honouring Retry-After
 */

const USER_AGENT = 'Mozilla/5.0 (compatible; SalesforceCareerAgent/1.1; personal job search)';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function isTimeout(error) {
    return error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || /timeout/i.test(error.message || '');
}

function isRetryable(error, retryOnTimeout) {
    if (!error.response) {
        if (isTimeout(error)) return retryOnTimeout;
        return error.code !== 'ERR_BAD_REQUEST';
    }

    const status = error.response.status;
    return status === 429 || status >= 500;
}

function retryDelay(error, attempt) {
    const header = error.response?.headers?.['retry-after'];
    const seconds = Number(header);

    if (Number.isFinite(seconds) && seconds > 0) {
        return Math.min(seconds * 1000, 60000);
    }

    return 1000 * 2 ** attempt;
}

export function createHttpClient({
    minIntervalMs = 1000,
    retries = 2,
    timeout = 20000,
    // Slow LLM calls: retrying after a timeout only multiplies the wait.
    retryOnTimeout = true,
    transport = axios
} = {}) {
    const lastRequestAt = new Map();

    async function throttle(url) {
        let host;
        try {
            host = new URL(url).host;
        } catch {
            host = 'unknown';
        }

        const waitFor = (lastRequestAt.get(host) || 0) + minIntervalMs - Date.now();

        if (waitFor > 0) {
            await sleep(waitFor);
        }

        lastRequestAt.set(host, Date.now());
    }

    async function request(config) {
        for (let attempt = 0; ; attempt++) {
            await throttle(config.url);

            try {
                const response = await transport.request({
                    timeout,
                    ...config,
                    headers: {
                        'User-Agent': USER_AGENT,
                        Accept: 'application/json',
                        ...config.headers
                    }
                });

                return response.data;
            } catch (error) {
                if (attempt >= retries || !isRetryable(error, retryOnTimeout)) {
                    const status = error.response?.status;
                    // Providers explain failures in the body (e.g. { error: { message } }).
                    const body = error.response?.data;
                    const detail = body?.error?.message || body?.message || (typeof body === 'string' ? body : '');
                    const wrapped = new Error(
                        `HTTP ${status ?? 'error'}${detail ? `: ${redact(String(detail)).slice(0, 300)}` : `: ${error.message}`}`
                        + ` (${config.method || 'GET'} ${redact(config.url)})`
                    );
                    wrapped.status = status;
                    throw wrapped;
                }

                await sleep(retryDelay(error, attempt));
            }
        }
    }

    return {
        get: (url, options = {}) => request({ ...options, method: 'GET', url }),
        post: (url, data, options = {}) => request({ ...options, method: 'POST', url, data })
    };
}

// Never let API keys reach logs.
export function redact(url = '') {
    return String(url)
        .replace(/(app_key|app_id|api_key|key|token)=([^&]+)/gi, '$1=***')
        .replace(/(jooble\.org\/api\/)[^/?]+/i, '$1***');
}
