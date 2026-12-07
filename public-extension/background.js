/*
 * Apply Assistant — background worker. One job: after the user clicks
 * "Open in Gmail", open the compose window and attach their saved CV.
 * It runs here (not in the popup) because Chrome closes the popup as soon
 * as the Gmail tab opens. Nothing is sent anywhere by this script.
 */
importScripts('lib/compose.js');

const GMAIL = 'https://mail.google.com/*';
const session = chrome.storage.session;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let taking = false;

async function waitForGmail(tabId, timeoutMs = 40000) {
    for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(500)) {
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (!tab) return false; // closed by the user
        if (tab.status === 'complete' && /^https:\/\/mail\.google\.com\//.test(tab.url || '')) return true;
    }
    return false;
}

async function openAndAttach(draft) {
    const tab = await chrome.tabs.create({ url: ApplyCompose.gmailComposeUrl(draft) });
    const { cv } = await chrome.storage.local.get('cv');
    if (!cv?.base64) return { attached: false, reason: 'no CV saved' };
    if (!(await chrome.permissions.contains({ origins: [GMAIL] }))) return { attached: false, reason: 'no Gmail access' };
    if (!(await waitForGmail(tab.id))) return { attached: false, reason: 'Gmail did not load (login page?)' };

    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/gmailAttach.js'] });
    const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: file => globalThis.ApplyGmailAttach.attach(file),
        args: [{ base64: cv.base64, fileName: cv.name, mimeType: cv.type }]
    });
    return result?.result || { attached: false, reason: 'no result' };
}

/** Takes the draft the popup left (once), opens Gmail and attaches the CV. */
async function processPending() {
    if (taking) return;
    taking = true;
    try {
        const { pendingGmail } = await session.get('pendingGmail');
        if (!pendingGmail) return;
        await session.remove('pendingGmail');
        const result = await openAndAttach(pendingGmail).catch(error => ({ attached: false, reason: error.message }));
        await session.set({ lastGmailAttach: { ...result, at: new Date().toISOString() } });
    } finally {
        taking = false;
    }
}

chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && message?.type === 'open-gmail') processPending();
});

// On macOS Chrome's permission prompt can close the popup before it hears "yes":
// the grant itself then starts the pending email.
chrome.permissions.onAdded.addListener(permissions => {
    if ((permissions.origins || []).includes(GMAIL)) processPending();
});
