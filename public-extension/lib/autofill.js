/*
 * Apply Assistant — page autofill (runs only when the user clicks the extension).
 * Requires lib/rules.js to be injected first (globalThis.CareerAgentRules).
 *
 * - Fills EMPTY, VISIBLE, EDITABLE text/number/email/tel inputs, textareas
 *   and selects whose label maps to a profile fact.
 * - Uses the native value setter + input/change events so React/Angular
 *   forms (LinkedIn, Naukri, Indeed) register the value.
 * - Never clicks buttons, never submits, never touches radios/checkboxes.
 * - Highlights what it filled and reports required fields left for the user.
 */
(function defineAutofill(global) {
    'use strict';

    const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio', 'file', 'password', 'search', 'date', 'color', 'range']);
    const MARK = 'data-apply-assistant-filled';

    function textOf(node) {
        return node ? String(node.textContent || '').replace(/\s+/g, ' ').trim() : '';
    }

    function labelFor(el, doc) {
        const parts = [];
        if (el.getAttribute('aria-label')) parts.push(el.getAttribute('aria-label'));

        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
            for (const id of labelledBy.split(/\s+/)) parts.push(textOf(doc.getElementById(id)));
        }

        if (el.id) {
            const css = doc.defaultView?.CSS;
            const escaped = css?.escape ? css.escape(el.id) : el.id.replace(/["\\]/g, '\\$&');
            const explicit = doc.querySelector(`label[for="${escaped}"]`);
            if (explicit) parts.push(textOf(explicit));
        }

        const wrapping = el.closest('label');
        if (wrapping) parts.push(textOf(wrapping).replace(textOf(el), ''));

        if (!parts.some(Boolean)) {
            // Nearest preceding text in the field's container (common on Naukri-style forms).
            let container = el.parentElement;
            for (let depth = 0; container && depth < 3; depth++, container = container.parentElement) {
                const clone = container.cloneNode(true);
                clone.querySelectorAll('input, textarea, select, option, button, script, style').forEach(node => node.remove());
                const text = textOf(clone);
                if (text && text.length <= 160) {
                    parts.push(text);
                    break;
                }
            }
        }

        const legend = el.closest('fieldset')?.querySelector('legend');
        if (legend && !parts.some(Boolean)) parts.push(textOf(legend));

        if (!parts.some(Boolean)) parts.push(el.getAttribute('placeholder') || el.getAttribute('name') || el.id || '');
        return parts.filter(Boolean).join(' ').trim();
    }

    function isVisible(el) {
        if (el.disabled || el.readOnly) return false;
        if (el.closest('[hidden], [aria-hidden="true"]')) return false;
        const view = el.ownerDocument.defaultView;
        for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
            const style = view.getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
        }
        return true;
    }

    function setNativeValue(el, value) {
        const proto = el.tagName === 'TEXTAREA'
            ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype
            : el.tagName === 'SELECT'
                ? el.ownerDocument.defaultView.HTMLSelectElement.prototype
                : el.ownerDocument.defaultView.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, value); else el.value = value;
        el.dispatchEvent(new el.ownerDocument.defaultView.Event('input', { bubbles: true }));
        el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }));
        el.dispatchEvent(new el.ownerDocument.defaultView.Event('blur', { bubbles: true }));
    }

    function fieldType(el) {
        if (el.tagName === 'SELECT') return 'select';
        if (el.tagName === 'TEXTAREA') return 'textarea';
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (type === 'number') {
            const step = el.getAttribute('step');
            return step && step !== '1' ? 'number' : 'number-int';
        }
        if (el.getAttribute('inputmode') === 'numeric') return 'number-int';
        return type;
    }

    function isEmpty(el) {
        if (el.tagName === 'SELECT') {
            const selected = el.options[el.selectedIndex];
            return !selected || !selected.value || /^(select|choose|--|please select)/i.test(selected.text.trim());
        }
        return !String(el.value || '').trim();
    }

    function isRequired(el) {
        return el.required || el.getAttribute('aria-required') === 'true';
    }

    function allDocuments(doc) {
        const docs = [doc];
        for (const frame of doc.querySelectorAll('iframe')) {
            try {
                if (frame.contentDocument) docs.push(frame.contentDocument); // same-origin only
            } catch {
                // cross-origin frame: not accessible
            }
        }
        return docs;
    }

    function fill(profile, { doc = global.document } = {}) {
        const Rules = global.CareerAgentRules;
        const report = { filled: [], needsYou: [], skipped: 0 };

        for (const currentDoc of allDocuments(doc)) {
            const fields = currentDoc.querySelectorAll('input, textarea, select');

            for (const el of fields) {
                const type = (el.getAttribute('type') || '').toLowerCase();
                if (el.tagName === 'INPUT' && SKIP_TYPES.has(type)) continue;
                if (!isVisible(el)) continue;

                const label = labelFor(el, currentDoc);
                const kind = fieldType(el);
                const key = Rules.classifyField(label, { tag: el.tagName.toLowerCase(), type: kind, profile });

                if (!isEmpty(el)) continue; // never overwrite what the user or site entered

                const value = key ? Rules.valueFor(key, profile, { type: kind, label }) : null;

                if (value === null || value === undefined || value === '') {
                    if (isRequired(el)) report.needsYou.push(label.slice(0, 80) || '(unlabelled field)');
                    else report.skipped++;
                    continue;
                }

                if (el.tagName === 'SELECT') {
                    const index = Rules.pickOption([...el.options].map(option => ({ text: option.text, value: option.value })), key, value, profile);
                    if (index < 0) {
                        if (isRequired(el)) report.needsYou.push(label.slice(0, 80));
                        continue;
                    }
                    setNativeValue(el, el.options[index].value);
                } else {
                    const max = Number(el.getAttribute('maxlength'));
                    setNativeValue(el, max > 0 ? value.slice(0, max) : value);
                }

                el.setAttribute(MARK, key);
                el.style.outline = '2px solid #2a78d6';
                el.style.outlineOffset = '1px';
                report.filled.push({ label: label.slice(0, 80), key });
            }
        }

        return report;
    }

    function attachCv({ base64, fileName, mimeType = 'application/pdf' }, { doc = global.document } = {}) {
        const Rules = global.CareerAgentRules;
        const view = doc.defaultView;
        const inputs = [...doc.querySelectorAll('input[type="file"]')]
            .filter(el => !el.disabled)
            .filter(el => Rules.isResumeInput(labelFor(el, doc)) || /pdf/.test(el.getAttribute('accept') || ''));

        if (!inputs.length) return { attached: false, reason: 'No CV/resume upload field found on this page' };
        if (typeof view.DataTransfer !== 'function') {
            return { attached: false, reason: 'This page does not allow attaching files automatically; upload your CV with the site’s button' };
        }

        const bytes = Uint8Array.from(view.atob(base64), char => char.charCodeAt(0));
        const file = new view.File([bytes], fileName, { type: mimeType });
        const transfer = new view.DataTransfer();
        transfer.items.add(file);

        const input = inputs[0];
        input.files = transfer.files;
        input.dispatchEvent(new view.Event('input', { bubbles: true }));
        input.dispatchEvent(new view.Event('change', { bubbles: true }));
        return { attached: true, fileName };
    }

    function showBanner(report, { doc = global.document } = {}) {
        doc.getElementById('apply-assistant-banner')?.remove();
        const banner = doc.createElement('div');
        banner.id = 'apply-assistant-banner';
        banner.setAttribute('role', 'status');
        banner.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:360px;padding:12px 14px;border-radius:10px;'
            + 'background:#0b0b0b;color:#fcfcfb;font:13px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)';
        const needs = report.needsYou.length ? ` ${report.needsYou.length} required field(s) need your answer.` : '';
        banner.textContent = `Apply Assistant filled ${report.filled.length} field(s), outlined in blue.${needs} Review everything, then submit on the site yourself.`;
        const close = doc.createElement('button');
        close.type = 'button';
        close.textContent = '×';
        close.setAttribute('aria-label', 'Close');
        close.style.cssText = 'margin-left:8px;background:none;border:none;color:inherit;font-size:16px;cursor:pointer';
        close.addEventListener('click', () => banner.remove());
        banner.appendChild(close);
        doc.body.appendChild(banner);
        return banner;
    }

    function pageInfo({ doc = global.document } = {}) {
        const meta = name => doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content') || '';
        const h1 = textOf(doc.querySelector('h1'));
        const title = h1 || meta('og:title') || doc.title;
        const main = doc.querySelector('main, [role="main"], article') || doc.body;
        return {
            url: doc.location?.href || '',
            title: title.slice(0, 200),
            siteName: meta('og:site_name'),
            documentTitle: doc.title.slice(0, 200),
            description: textOf(main).slice(0, 8000)
        };
    }

    /*
     * Text of the hiring post the user is looking at (only when they click):
     * their selection if any; else the post body on LinkedIn (its text block,
     * not the comments, so commenters' emails aren't picked up); else the page.
     */
    function postText({ doc = global.document } = {}) {
        const selection = String(doc.defaultView?.getSelection?.() || '').trim();
        if (selection.length >= 20) return { text: selection.slice(0, 12000), from: 'selection', url: doc.location?.href || '' };

        const post = doc.querySelector('[data-urn*="urn:li:activity"], [data-id*="urn:li:activity"], article') || doc;
        const body = post.querySelector('.update-components-text, .feed-shared-update-v2__description, .feed-shared-inline-show-more-text, [data-test-id="main-feed-activity-card__commentary"], .attributed-text-segment-list__container');
        if (body && textOf(body).length >= 20) {
            return { text: String(body.innerText || body.textContent || '').trim().slice(0, 12000), from: 'post', url: doc.location?.href || '' };
        }

        const main = doc.querySelector('main, [role="main"]') || doc.body;
        return { text: String(main.innerText || main.textContent || '').trim().slice(0, 12000), from: 'page', url: doc.location?.href || '' };
    }

    global.CareerAgentAutofill = { fill, attachCv, showBanner, pageInfo, labelFor, postText };
})(globalThis);
