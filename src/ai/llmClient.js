import { createHttpClient } from '../utils/http.js';
import { createAnthropicProvider } from './providers/anthropic.js';
import { createGeminiProvider } from './providers/gemini.js';
import { createOpenAiProvider } from './providers/openai.js';

/*
 * Provider-agnostic LLM client. Switch providers with LLM_PROVIDER;
 * nothing else in the app knows which provider is used.
 */

const FACTORIES = {
    openai: createOpenAiProvider,
    anthropic: createAnthropicProvider,
    gemini: createGeminiProvider
};

export function createLlmClient(env, { http } = {}) {
    const providerName = env.LLM_PROVIDER || 'none';

    if (providerName === 'none') {
        return { enabled: false, reason: 'LLM_PROVIDER is "none" (deterministic analysis only)' };
    }

    if (!env.LLM_API_KEY) {
        return { enabled: false, reason: `LLM_API_KEY is not set for provider "${providerName}"` };
    }

    const factory = FACTORIES[providerName];

    if (!factory) {
        return { enabled: false, reason: `Unknown LLM_PROVIDER "${providerName}"` };
    }

    try {
        const provider = factory({
            apiKey: env.LLM_API_KEY,
            model: env.LLM_MODEL,
            thinkingLevel: env.LLM_THINKING_LEVEL || 'low',
            http: http || createHttpClient({
                minIntervalMs: 500,
                retries: 2,
                timeout: env.LLM_TIMEOUT_MS || 180000,
                retryOnTimeout: false
            })
        });

        return { enabled: true, provider: provider.name, model: provider.model, generateJson: provider.generateJson };
    } catch (error) {
        return { enabled: false, reason: error.message };
    }
}
