import crypto from 'node:crypto';
import { google } from 'googleapis';
import { env } from '../../config/env.js';
import { createLogger } from '../../utils/logger.js';
import { createDbTokenStore, createTokenStore } from './tokenStore.js';

/*
 * Google OAuth2 for the user's own Gmail.
 *
 * Scopes (least privilege for what the agent does):
 *   gmail.modify  - read job alerts + replies, create/apply the label
 *                   (no permanent delete)
 *   gmail.compose - create drafts and send emails
 * A token granted with the Phase 2 read-only scope must be reconnected.
 */

const log = createLogger('gmail-auth');

export const SCOPES = [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.compose'
];

export function missingScopes(grantedScopeString = '') {
    const granted = new Set(String(grantedScopeString).split(' ').filter(Boolean));
    return SCOPES.filter(scope => !granted.has(scope));
}

const pendingStates = new Map();
const STATE_TTL_MS = 10 * 60 * 1000;

export function gmailConfigStatus() {
    const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'TOKEN_ENCRYPTION_KEY']
        .filter(key => !env[key]);

    return { configured: missing.length === 0, missing };
}

function createOAuthClient() {
    const status = gmailConfigStatus();

    if (!status.configured) {
        throw new Error(`Gmail not configured. Missing: ${status.missing.join(', ')}`);
    }

    return new google.auth.OAuth2(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_REDIRECT_URI);
}

function tokenStore() {
    return env.STORAGE === 'mongo'
        ? createDbTokenStore({ hexKey: env.TOKEN_ENCRYPTION_KEY })
        : createTokenStore({ hexKey: env.TOKEN_ENCRYPTION_KEY });
}

export function createAuthUrl() {
    const state = crypto.randomBytes(16).toString('hex');
    pendingStates.set(state, Date.now() + STATE_TTL_MS);

    return createOAuthClient().generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: SCOPES,
        state
    });
}

export async function handleOAuthCallback({ code, state }) {
    const expiresAt = pendingStates.get(state);
    pendingStates.delete(state);

    if (!expiresAt || expiresAt < Date.now()) {
        throw Object.assign(new Error('Invalid or expired OAuth state. Start the connection again.'), { status: 400 });
    }

    const client = createOAuthClient();
    const { tokens } = await client.getToken(code);

    if (!tokens.refresh_token) {
        log.warn('Google returned no refresh_token; the connection will expire. Remove app access in your Google account and reconnect.');
    }

    await tokenStore().save(tokens);
    client.setCredentials(tokens);

    const gmail = google.gmail({ version: 'v1', auth: client });
    const profile = await gmail.users.getProfile({ userId: 'me' });

    log.info('Gmail connected');
    return { emailAddress: profile.data.emailAddress, scopes: tokens.scope };
}

/** Returns an authorized OAuth2 client, or null if Gmail isn't connected yet. */
export async function getAuthorizedClient() {
    if (!gmailConfigStatus().configured) {
        return null;
    }

    const store = tokenStore();
    const tokens = await store.load();

    if (!tokens) {
        return null;
    }

    const client = createOAuthClient();
    client.setCredentials(tokens);

    // Persist refreshed access tokens (refresh_token is only sent once).
    client.on('tokens', fresh => {
        store.save({ ...tokens, ...fresh }).catch(error => log.error('Failed to persist refreshed token', error));
    });

    return client;
}

export async function connectionStatus() {
    const config = gmailConfigStatus();

    if (!config.configured) {
        return { connected: false, ...config };
    }

    const tokens = await tokenStore().load().catch(() => null);

    return {
        connected: Boolean(tokens),
        configured: true,
        missingScopes: tokens ? missingScopes(tokens.scope) : SCOPES,
        scopes: tokens?.scope?.split(' ') || []
    };
}

export async function disconnect() {
    const client = await getAuthorizedClient();

    if (client) {
        await client.revokeCredentials().catch(() => {});
    }

    await tokenStore().clear();
}
