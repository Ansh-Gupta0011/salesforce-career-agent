/*
 * Apply Assistant — read a LinkedIn post from its page HTML (fast path for a
 * pasted link). The HTML is parsed with DOMParser, which never runs the page's
 * scripts. Defines globalThis.ApplyLinkedIn.
 *
 * Public post pages (linkedin.com/posts/…, /feed/update/…) are rendered on the
 * server for search engines, so the full text is in the HTML: as structured data
 * (JSON-LD "articleBody"), in the post body, and shortened in og:description.
 */
(function defineLinkedIn(global) {
    'use strict';

    const POST_TYPES = /SocialMediaPosting|DiscussionForumPosting|Article|BlogPosting|NewsArticle/i;
    const BODY_SELECTORS = [
        '[data-test-id="main-feed-activity-card__commentary"]',
        '.attributed-text-segment-list__content',
        '.feed-shared-update-v2__description',
        '.update-components-text',
        '.share-update-card__update-text'
    ];

    function textOf(element) {
        const copy = element.cloneNode(true);
        for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
        for (const block of copy.querySelectorAll('p, li, div')) block.append('\n');
        return String(copy.textContent || '').replace(/[ \t ]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
    }

    function fromJsonLd(doc) {
        const found = [];
        const visit = node => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) return node.forEach(visit);
            const type = [].concat(node['@type'] || []).join(' ');
            const body = node.articleBody || (POST_TYPES.test(type) ? node.text : '');
            if (typeof body === 'string' && body.trim()) found.push(body.trim());
            visit(node['@graph']);
        };
        for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
            try {
                visit(JSON.parse(script.textContent));
            } catch {
                // not valid JSON: ignore
            }
        }
        return found[0] || '';
    }

    function meta(doc, name) {
        return doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')?.trim() || '';
    }

    /**
     * @returns {{ text: string, source: 'json-ld'|'body'|'meta' } | null}
     * null when the HTML is a login wall or holds no post.
     */
    function postFromHtml(html, { DOMParser = global.DOMParser } = {}) {
        const doc = new DOMParser().parseFromString(String(html).slice(0, 3000000), 'text/html');
        if (doc.querySelector('form[action*="login"], form[action*="checkpoint"]') && !doc.querySelector('script[type="application/ld+json"]')) return null;

        let text = fromJsonLd(doc);
        let source = 'json-ld';
        if (text.length < 40) {
            const main = doc.querySelector('[data-test-id="main-feed-activity-card"], article, main') || doc;
            const element = BODY_SELECTORS.map(selector => main.querySelector(selector)).find(node => node && textOf(node).length >= 40);
            text = element ? textOf(element) : '';
            source = 'body';
        }
        const description = meta(doc, 'og:description') || meta(doc, 'description');
        // The short description alone is used only when it holds an email: a login
        // page's generic description must never look like a post.
        if (text.length < 40 && /@[a-z0-9-]+\./i.test(description)) {
            text = description;
            source = 'meta';
        }
        if (text.length < 40) return null;
        // The short description sometimes keeps an email the body lost (e.g. inside a link).
        if (!/@[a-z0-9-]+\./i.test(text) && /@[a-z0-9-]+\./i.test(description)) text += `\n\n${description}`;
        return { text: text.slice(0, 12000), source };
    }

    global.ApplyLinkedIn = { postFromHtml };
})(globalThis);
