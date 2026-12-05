import * as cheerio from 'cheerio';
import { isIndiaLocation } from './normalize.js';

/*
 * Extracts job listings from LinkedIn / Naukri / Indeed job-alert emails.
 *
 * Alert emails contain links, titles, company and location, but not the
 * full job description. Jobs are therefore flagged descriptionComplete=false
 * and experience is taken only when the email states it (Naukri shows "2-5 Yrs").
 *
 * Email layouts change over time, so parsing is link-driven: find job links
 * by URL pattern, then read the text lines in the block around each link.
 */

const PLATFORMS = [
    {
        name: 'LinkedIn',
        match: /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?#]*?-)?(\d{6,})/i,
        url: id => `https://www.linkedin.com/jobs/view/${id}/`
    },
    {
        name: 'Indeed',
        match: /indeed\.[a-z.]+\/.*?[?&](?:jk|vjk)=([a-f0-9]{16})/i,
        url: id => `https://in.indeed.com/viewjob?jk=${id}`
    },
    {
        name: 'Naukri',
        match: /naukri\.com\/job-listings-([a-z0-9-]+?-\d{9,15})(?=[/?#&]|$)/i,
        url: id => `https://www.naukri.com/job-listings-${id}`
    }
];

const GENERIC_LINK_TEXT = /^(view( job)?|apply( now)?|easy apply|see (more|all|jobs?).*|save|jobs?|more jobs.*|view all.*|search.*|unsubscribe|manage.*|settings|.{0,3})$/i;
const NOISE_LINE = /\bago\b|applicants?|easy apply|actively recruiting|promoted|alumni|connections?|be an early applicant|^new$|^view job$|^apply$|^save$|reviews?$|^\d+(\.\d+)?$|★/i;
const EXPERIENCE_LINE = /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*yrs?|(\d+(?:\.\d+)?)\s*\+?\s*yrs?\b/i;
const SALARY_LINE = /₹|\blpa\b|lacs?|lakhs?|salary|not disclosed|per (year|annum|month)/i;

/** Follow redirect wrappers (?url=, ?u=, ?dest=...) and decode. */
export function unwrapUrl(href = '') {
    let value = String(href);

    for (let i = 0; i < 3; i++) {
        let decoded;
        try {
            decoded = decodeURIComponent(value);
        } catch {
            decoded = value;
        }

        try {
            const url = new URL(decoded);
            const inner = ['url', 'u', 'dest', 'destination', 'redirect', 'target', 'q']
                .map(key => url.searchParams.get(key))
                .find(candidate => candidate && /^https?:\/\//i.test(candidate));

            if (inner) {
                value = inner;
                continue;
            }
        } catch {
            // not a URL; fall through
        }

        return decoded;
    }

    return value;
}

export function matchJobLink(href) {
    const url = unwrapUrl(href);

    for (const platform of PLATFORMS) {
        const match = url.match(platform.match);

        if (match) {
            return { platform: platform.name, id: match[1].toLowerCase(), url: platform.url(match[1]) };
        }
    }

    return null;
}

function textLines($, element) {
    const lines = [];

    const walk = node => {
        if (node.type === 'text') {
            const text = node.data.replace(/\s+/g, ' ').trim();
            if (text) lines.push(text);
        } else if (node.type === 'tag' && !['style', 'script', 'head'].includes(node.name)) {
            for (const child of node.children || []) walk(child);
        }
    };

    walk(element);

    // Split "Company · Location" / "Company | Location" style lines.
    return lines
        .flatMap(line => line.split(/\s+[·•|]\s+/))
        .map(line => line.trim())
        .filter((line, index, all) => line && line !== all[index - 1]);
}

/** Smallest ancestor that contains this job's links and no other job's links. */
function jobBlock($, anchor, jobKey, keyOf) {
    let node = $(anchor);
    let best = node;

    for (let depth = 0; depth < 8; depth++) {
        const parent = node.parent();
        if (!parent.length || parent.is('body, html')) break;

        const keys = new Set(
            parent.find('a[href]').toArray().map(a => keyOf(a)).filter(Boolean)
        );

        if (keys.size > 1 || !keys.has(jobKey)) break;

        best = parent;
        node = parent;

        if (parent.text().length > 1500) break;
    }

    return best;
}

export function parseJobAlertHtml(html, { receivedAt = null } = {}) {
    const $ = cheerio.load(html || '');
    const groups = new Map();

    const keyOf = anchor => {
        const link = matchJobLink($(anchor).attr('href'));
        return link ? `${link.platform}:${link.id}` : null;
    };

    $('a[href]').each((_, anchor) => {
        const link = matchJobLink($(anchor).attr('href'));
        if (!link) return;

        const key = `${link.platform}:${link.id}`;
        const group = groups.get(key) || { ...link, anchors: [] };
        group.anchors.push(anchor);
        groups.set(key, group);
    });

    const jobs = [];

    for (const [key, group] of groups) {
        const titleAnchor = group.anchors.find(anchor => {
            const text = $(anchor).text().replace(/\s+/g, ' ').trim();
            return text.length >= 4 && text.length <= 150 && !GENERIC_LINK_TEXT.test(text);
        });

        if (!titleAnchor) continue;

        const title = $(titleAnchor).text().replace(/\s+/g, ' ').trim();
        const block = jobBlock($, titleAnchor, key, keyOf);
        const lines = textLines($, block.get(0)).filter(line => line !== title);

        const experienceLine = lines.find(line => EXPERIENCE_LINE.test(line) && line.length < 40);
        const salaryLine = lines.find(line => SALARY_LINE.test(line) && line.length < 60);

        const informative = lines.filter(line =>
            line !== experienceLine
            && line !== salaryLine
            && !NOISE_LINE.test(line)
            && !GENERIC_LINK_TEXT.test(line)
            && line.length <= 120
        );

        const locationLine = informative.find(line => isIndiaLocation(line) || /\bremote\b|\bhybrid\b|on-?site/i.test(line));
        const company = informative.find(line => line !== locationLine) || null;

        jobs.push({
            platform: group.platform,
            platformJobId: group.id,
            jobUrl: group.url,
            title,
            company,
            location: locationLine || null,
            experience: experienceLine || null,
            salary: salaryLine || null,
            receivedAt
        });
    }

    return jobs;
}
