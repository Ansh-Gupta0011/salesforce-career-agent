import { google } from 'googleapis';
import { gmailAlertSenders } from '../config/sources.js';
import { getAuthorizedClient } from '../integrations/gmail/auth.js';
import { inferWorkMode, isSalesforceRelated } from './normalize.js';
import { parseJobAlertHtml } from './gmailAlertParser.js';

/*
 * Reads LinkedIn / Naukri / Indeed job-alert emails from the user's Gmail
 * (read-only) and turns each listed job into a NormalizedJob.
 * No job site is scraped: only emails the sites sent to the user are read.
 */

export const SOURCE_SUFFIX = ' (Gmail alert)';

function decodeBase64Url(data = '') {
    return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

export function extractHtml(payload) {
    if (!payload) return '';

    if (payload.mimeType === 'text/html' && payload.body?.data) {
        return decodeBase64Url(payload.body.data);
    }

    for (const part of payload.parts || []) {
        const html = extractHtml(part);
        if (html) return html;
    }

    return '';
}

export function normalize(item) {
    if (!isSalesforceRelated(item.title, '')) {
        return null;
    }

    return {
        title: item.title,
        company: item.company || 'Unknown',
        location: item.location || 'Not specified',
        jobUrl: item.jobUrl,
        description: '',
        descriptionComplete: false,
        source: `${item.platform}${SOURCE_SUFFIX}`,
        sourceJobId: item.platformJobId,
        postedAt: item.receivedAt,
        experience: item.experience || 'Not specified',
        salary: item.salary || 'Not disclosed',
        workMode: inferWorkMode({ title: item.title, location: item.location || '' })
    };
}

export default {
    name: 'gmail',
    label: 'Gmail job alerts',

    async isEnabled() {
        const client = await getAuthorizedClient().catch(() => null);
        return client
            ? { enabled: true }
            : { enabled: false, reason: 'Gmail not connected (open /api/auth/google/start)' };
    },

    async fetch({ env, log }) {
        const auth = await getAuthorizedClient();
        const gmail = google.gmail({ version: 'v1', auth });

        const query = `from:(${gmailAlertSenders.join(' OR ')}) newer_than:${env.GMAIL_ALERT_LOOKBACK_DAYS}d`;
        const messageIds = [];
        let pageToken;

        do {
            const { data } = await gmail.users.messages.list({ userId: 'me', q: query, maxResults: 100, pageToken });
            messageIds.push(...(data.messages || []).map(message => message.id));
            pageToken = data.nextPageToken;
        } while (pageToken && messageIds.length < 300);

        const items = [];
        const failures = [];

        for (const id of messageIds) {
            try {
                const { data } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
                const html = extractHtml(data.payload);
                const receivedAt = data.internalDate ? new Date(Number(data.internalDate)) : null;

                items.push(...parseJobAlertHtml(html, { receivedAt }));
            } catch (error) {
                failures.push(`${id}: ${error.message}`);
            }
        }

        log.info(`Gmail alerts: ${messageIds.length} emails, ${items.length} job links`);

        return { items, partialFailures: failures };
    },

    normalize
};
