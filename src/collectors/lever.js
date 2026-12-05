import { leverCompanies } from '../config/sources.js';
import {
    cleanInline,
    htmlToText,
    inferEmploymentType,
    inferWorkMode,
    isIndiaLocation,
    isSalesforceRelated
} from './normalize.js';

/*
 * Lever public Postings API — no key needed.
 * GET https://api.lever.co/v0/postings/{site}?mode=json
 * Each site is a complete listing, so it is authoritative per company.
 */

export const SOURCE = 'Lever';

export function buildDescription(item) {
    const parts = [item.descriptionPlain || htmlToText(item.description)];

    for (const list of item.lists || []) {
        parts.push(cleanInline(list.text));
        parts.push(htmlToText(list.content));
    }

    parts.push(item.additionalPlain || htmlToText(item.additional));

    return parts.filter(Boolean).join('\n');
}

export function normalize(item) {
    const title = cleanInline(item.text);
    const location = cleanInline(item.categories?.location) || 'Not specified';
    const allLocations = (item.categories?.allLocations || []).map(cleanInline);
    const description = buildDescription(item);

    const inIndia = [location, ...allLocations].some(isIndiaLocation)
        || String(item.country || '').toUpperCase() === 'IN';

    if (!inIndia && item.workplaceType !== 'remote') {
        return null;
    }

    if (!isSalesforceRelated(title, description)) {
        return null;
    }

    return {
        title,
        company: item._company,
        location,
        additionalLocations: allLocations.filter(value => value !== location),
        jobUrl: item.hostedUrl,
        description,
        descriptionComplete: true,
        source: SOURCE,
        sourceJobId: `${item._site}:${item.id}`,
        postedAt: item.createdAt || null,
        employmentType: inferEmploymentType(item.categories?.commitment),
        workMode: inferWorkMode({
            explicit: item.workplaceType === 'unspecified' ? '' : item.workplaceType,
            title,
            location,
            description
        })
    };
}

export default {
    name: 'lever',
    label: SOURCE,

    isEnabled() {
        return leverCompanies.length
            ? { enabled: true }
            : { enabled: false, reason: 'No companies in src/config/sources.js → leverCompanies' };
    },

    async fetch({ http, log }) {
        const items = [];
        const completeScopes = [];
        const failures = [];

        for (const { token, company } of leverCompanies) {
            try {
                const data = await http.get(
                    `https://api.lever.co/v0/postings/${encodeURIComponent(token)}`,
                    { params: { mode: 'json' } }
                );

                for (const job of Array.isArray(data) ? data : []) {
                    items.push({ ...job, _site: token, _company: company });
                }

                completeScopes.push({
                    source: SOURCE,
                    sourceJobId: new RegExp(`^${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`)
                });
            } catch (error) {
                failures.push(`${token}: ${error.message}`);
            }
        }

        if (failures.length) {
            log.warn(`Lever: ${failures.length} companies failed`, failures);
        }

        return { items, completeScopes, partialFailures: failures };
    },

    normalize
};
