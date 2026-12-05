/*
 * In-memory Gmail with the same interface as src/integrations/gmail/gmailClient.js.
 * Used to test outreach end-to-end without touching a real mailbox.
 */

export function fakeGmail({ me = 'me@gmail.com', failWith = null } = {}) {
    let counter = 0;
    const next = prefix => `${prefix}${++counter}`;

    const gmail = {
        me,
        calls: [],
        labels: new Map(),
        drafts: new Map(),      // draftId -> messageId
        messages: new Map(),    // messageId -> message

        async getProfileEmail() { return me; },

        async ensureLabel(name) {
            gmail.calls.push(['ensureLabel', name]);
            if (!gmail.labels.has(name)) gmail.labels.set(name, `Label_${gmail.labels.size + 1}`);
            return gmail.labels.get(name);
        },

        store(raw, threadId, labelIds) {
            const id = next('m');
            const message = {
                id, raw, threadId: threadId || next('t'), labelIds: [...labelIds],
                internalDate: new Date(), snippet: '', from: me, subject: '', autoSubmitted: null
            };
            gmail.messages.set(id, message);
            return message;
        },

        async createDraft(raw, threadId) {
            if (failWith) throw failWith;
            gmail.calls.push(['createDraft']);
            const message = gmail.store(raw, threadId, ['DRAFT']);
            const draftId = next('d');
            gmail.drafts.set(draftId, message.id);
            return { draftId, messageId: message.id, threadId: message.threadId };
        },

        async sendDraft(draftId) {
            gmail.calls.push(['sendDraft', draftId]);
            const message = gmail.messages.get(gmail.drafts.get(draftId));
            gmail.drafts.delete(draftId);
            message.labelIds = message.labelIds.filter(label => label !== 'DRAFT').concat('SENT');
            message.internalDate = new Date();
            return { messageId: message.id, threadId: message.threadId };
        },

        async draftExists(draftId) { return gmail.drafts.has(draftId); },

        async sendMessage(raw, threadId) {
            if (failWith) throw failWith;
            gmail.calls.push(['sendMessage', threadId || null]);
            const message = gmail.store(raw, threadId, ['SENT']);
            return { messageId: message.id, threadId: message.threadId };
        },

        async addLabels(messageId, labelIds) {
            gmail.messages.get(messageId)?.labelIds.push(...labelIds);
        },

        async getMessageMeta(messageId) {
            const message = gmail.messages.get(messageId);
            if (!message) throw Object.assign(new Error('Not Found'), { code: 404 });
            return { labelIds: message.labelIds, rfcMessageId: `<${messageId}@mail.gmail.com>`, threadId: message.threadId };
        },

        async getThreadMessages(threadId) {
            return [...gmail.messages.values()].filter(message => message.threadId === threadId);
        },

        // Test helpers
        deleteDraft(draftId) {
            gmail.messages.delete(gmail.drafts.get(draftId));
            gmail.drafts.delete(draftId);
        },

        receive(threadId, { from, subject = 'Re: Application', snippet = '', autoSubmitted = null, at = new Date() }) {
            const id = next('in');
            gmail.messages.set(id, { id, threadId, labelIds: ['INBOX'], internalDate: at, snippet, from, subject, autoSubmitted, raw: null });
            return id;
        },

        decoded(messageId) {
            return Buffer.from(gmail.messages.get(messageId).raw, 'base64url').toString('utf8');
        }
    };

    return gmail;
}

/** Fake HTTP for the contact resolver: map URL prefix -> response | Error. */
export function fakeHttp(routes) {
    const http = {
        requests: [],
        async get(url, options = {}) {
            const full = options.params ? `${url}?${new URLSearchParams(options.params)}` : url;
            http.requests.push(full);
            const key = Object.keys(routes).find(prefix => full.startsWith(prefix));
            const value = key ? routes[key] : Object.assign(new Error('HTTP 404'), { status: 404 });
            if (value instanceof Error) throw value;
            return typeof value === 'function' ? value(full) : value;
        }
    };
    return http;
}
