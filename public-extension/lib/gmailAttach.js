/*
 * Apply Assistant — put the user's CV into the Gmail compose window the
 * extension just opened. Injected only into that tab, only after the user
 * clicked "Open in Gmail". It reads nothing from the mailbox: it looks for the
 * compose box, adds one file, and shows a short note. Defines globalThis.ApplyGmailAttach.
 */
(function defineGmailAttach(global) {
    'use strict';

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const BODY = 'div[aria-label="Message Body"][contenteditable="true"], div[role="textbox"][contenteditable="true"], div[g_editable="true"]';

    function makeFile(view, { base64, fileName, mimeType }) {
        const bytes = Uint8Array.from(view.atob(base64), char => char.charCodeAt(0));
        return new view.File([bytes], fileName, { type: mimeType || 'application/pdf' });
    }

    function transferWith(view, file) {
        const transfer = new view.DataTransfer();
        transfer.items.add(file);
        return transfer;
    }

    // Gmail shows the attachment as a chip with the file name.
    function attachedChip(doc, fileName) {
        const base = fileName.replace(/\.[a-z0-9]+$/i, '');
        return [...doc.querySelectorAll('[role="link"], a, div, span')]
            .some(el => el.childElementCount === 0 && el.closest('#apply-assistant-note') === null && (el.textContent || '').includes(base));
    }

    function note(doc, text, ok) {
        doc.getElementById('apply-assistant-note')?.remove();
        const box = doc.createElement('div');
        box.id = 'apply-assistant-note';
        box.setAttribute('role', 'status');
        box.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:360px;padding:12px 14px;border-radius:10px;'
            + `background:${ok ? '#0b0b0b' : '#7a1f1f'};color:#fff;font:13px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)`;
        box.textContent = text;
        const close = doc.createElement('button');
        close.type = 'button';
        close.textContent = '×';
        close.setAttribute('aria-label', 'Close');
        close.style.cssText = 'margin-left:8px;background:none;border:none;color:inherit;font-size:16px;cursor:pointer';
        close.addEventListener('click', () => box.remove());
        box.appendChild(close);
        doc.body.appendChild(box);
        setTimeout(() => box.remove(), 15000);
    }

    /**
     * @returns {Promise<{ attached: boolean, confirmed?: boolean, method?: string, reason?: string }>}
     */
    async function attach(cv, { doc = global.document, timeoutMs = 20000, confirmMs = 8000, poll = 300 } = {}) {
        const view = doc.defaultView;
        if (typeof view.DataTransfer !== 'function') return report(doc, cv, { attached: false, reason: 'This browser does not allow adding files automatically.' });

        // Wait for the compose box to appear (Gmail builds it with JavaScript).
        let body = null;
        for (const end = Date.now() + timeoutMs; Date.now() < end; await wait(poll)) {
            body = doc.querySelector(BODY);
            if (body) break;
        }
        if (!body) return report(doc, cv, { attached: false, reason: 'The Gmail compose window did not open (are you logged in to Gmail?).' });

        const file = makeFile(view, cv);
        let method = null;

        // 1. Gmail's own hidden "attach files" input.
        const input = doc.querySelector('input[type="file"][name="Filedata"]') || doc.querySelector('input[type="file"][multiple]');
        if (input) {
            input.files = transferWith(view, file).files;
            input.dispatchEvent(new view.Event('change', { bubbles: true }));
            method = 'input';
        } else {
            // 2. Drag and drop onto the email, like dropping a file from Finder.
            const transfer = transferWith(view, file);
            for (const type of ['dragenter', 'dragover', 'drop']) {
                const Drag = typeof view.DragEvent === 'function' ? view.DragEvent : view.Event;
                const event = new Drag(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
                if (!event.dataTransfer) Object.defineProperty(event, 'dataTransfer', { value: transfer });
                body.dispatchEvent(event);
            }
            method = 'drop';
        }

        for (const end = Date.now() + confirmMs; Date.now() < end; await wait(poll)) {
            if (attachedChip(doc, cv.fileName)) return report(doc, cv, { attached: true, confirmed: true, method });
        }
        return report(doc, cv, { attached: false, method, reason: 'Gmail did not accept the file automatically.' });
    }

    function report(doc, cv, result) {
        if (doc.body) {
            note(doc, result.attached
                ? `Apply Assistant attached ${cv.fileName}. Check the email, then press Send.`
                : `Apply Assistant couldn't attach your CV: ${result.reason} Please attach ${cv.fileName} with the paperclip.`, result.attached);
        }
        return result;
    }

    global.ApplyGmailAttach = { attach };
})(globalThis);
