import { searchConfig } from '../config/sources.js';
import {
    cleanInline,
    htmlToText,
    inferEmploymentType,
    isSalesforceRelated
} from './normalize.js';

/*
 * Jooble REST API (https://jooble.org/api/about).
 * POST https://jooble.org/api/{key}. Snippets only.
 */

export const SOURCE = 'Jooble';

export function normalize(item) {
    const title = cleanInline(item.title);
    const description = htmlToText(item.snippet);

    if (!isSalesforceRelated(title, description)) {
        return null;
    }

    return {
        title,
        company: cleanInline(item.company) || 'Unknown',
        location: cleanInline(item.location) || 'India',
        jobUrl: item.link,
        description,
        descriptionComplete: false,
        source: SOURCE,
        sourceJobId: item.id !== undefined && item.id !== null ? String(item.id) : undefined,
        postedAt: item.updated || null,
        employmentType: inferEmploymentType(item.type),
        salary: cleanInline(item.salary) || 'Not disclosed'
    };
}

export default {
    name: 'jooble',
    label: SOURCE,

    isEnabled(env) {
        return env.JOOBLE_API_KEY
            ? { enabled: true }
            : { enabled: false, reason: 'JOOBLE_API_KEY not set' };
    },

    async fetch({ http, env, log, search = searchConfig }) {
        const items = [];
        const failures = [];

        for (const keywords of search.keywords) {
            for (const location of search.locations) {
                try {
                    const data = await http.post(
                        `https://jooble.org/api/${env.JOOBLE_API_KEY}`,
                        { keywords, location, page: '1' },
                        { headers: { 'Content-Type': 'application/json' } }
                    );

                    items.push(...(data?.jobs || []));
                } catch (error) {
                    failures.push(`${keywords} @ ${location}: ${error.message}`);
                }
            }
        }

        if (failures.length) {
            log.warn(`Jooble: ${failures.length} queries failed`, failures);
        }

        if (!items.length && failures.length) {
            throw new Error(`All Jooble queries failed. First: ${failures[0]}`);
        }

        return { items, partialFailures: failures };
    },

    normalize
};
