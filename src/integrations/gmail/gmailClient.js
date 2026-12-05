import { google } from 'googleapis';
import { getAuthorizedClient } from './auth.js';

/*
 * Thin adapter over the Gmail API. Everything outreach needs goes through
 * these methods, so tests can substitute a fake with the same shape.
 */

export function createGmailClient(auth) {
    const gmail = google.gmail({ version: 'v1', auth });
    const userId = 'me';

    const header = (message, name) =>
        message?.payload?.headers?.find(item => item.name.toLowerCase() === name.toLowerCase())?.value || null;

    return {
        async getProfileEmail() {
            const { data } = await gmail.users.getProfile({ userId });
            return data.emailAddress;
        },

        async ensureLabel(name) {
            const { data } = await gmail.users.labels.list({ userId });
            const existing = (data.labels || []).find(label => label.name.toLowerCase() === name.toLowerCase());
            if (existing) return existing.id;

            const created = await gmail.users.labels.create({
                userId,
                requestBody: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }
            });
            return created.data.id;
        },

        async createDraft(raw, threadId) {
            const { data } = await gmail.users.drafts.create({
                userId,
                requestBody: { message: { raw, ...(threadId ? { threadId } : {}) } }
            });
            return { draftId: data.id, messageId: data.message?.id, threadId: data.message?.threadId };
        },

        async sendDraft(draftId) {
            const { data } = await gmail.users.drafts.send({ userId, requestBody: { id: draftId } });
            return { messageId: data.id, threadId: data.threadId };
        },

        async draftExists(draftId) {
            try {
                await gmail.users.drafts.get({ userId, id: draftId, format: 'minimal' });
                return true;
            } catch (error) {
                if (error?.code === 404 || error?.response?.status === 404) return false;
                throw error;
            }
        },

        async sendMessage(raw, threadId) {
            const { data } = await gmail.users.messages.send({
                userId,
                requestBody: { raw, ...(threadId ? { threadId } : {}) }
            });
            return { messageId: data.id, threadId: data.threadId };
        },

        async addLabels(messageId, labelIds) {
            await gmail.users.messages.modify({ userId, id: messageId, requestBody: { addLabelIds: labelIds } });
        },

        async getMessageMeta(messageId) {
            const { data } = await gmail.users.messages.get({
                userId,
                id: messageId,
                format: 'metadata',
                metadataHeaders: ['Message-ID']
            });
            return { labelIds: data.labelIds || [], rfcMessageId: header(data, 'Message-ID'), threadId: data.threadId };
        },

        async getThreadMessages(threadId) {
            const { data } = await gmail.users.threads.get({
                userId,
                id: threadId,
                format: 'metadata',
                metadataHeaders: ['From', 'Subject', 'Auto-Submitted', 'Message-ID']
            });

            return (data.messages || []).map(message => ({
                id: message.id,
                labelIds: message.labelIds || [],
                internalDate: new Date(Number(message.internalDate)),
                snippet: message.snippet || '',
                from: header(message, 'From') || '',
                subject: header(message, 'Subject') || '',
                autoSubmitted: header(message, 'Auto-Submitted')
            }));
        }
    };
}

/** Authorized Gmail client, or null when Gmail isn't connected. */
export async function getGmailClient() {
    const auth = await getAuthorizedClient();
    return auth ? createGmailClient(auth) : null;
}
