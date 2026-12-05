import { greenhouseBoards } from '../config/sources.js';
import { cleanInline, htmlToText, isIndiaLocation, isSalesforceRelated } from './normalize.js';

/*
 * Greenhouse public Job Board API — no key needed.
 * GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true
 * Each board is a complete listing, so it is authoritative per board.
 */

export const SOURCE = 'Greenhouse';

export function normalize(item) {
    const title = cleanInline(item.title);
    const description = htmlToText(item.content);
    const location = cleanInline(item.location?.name) || 'Not specified';

    if (!isIndiaLocation(location) && !/remote/i.test(location)) {
        return null;
    }

    if (!isSalesforceRelated(title, description)) {
        return null;
    }

    return {
        title,
        company: item._company,
        location,
        jobUrl: item.absolute_url,
        description,
        descriptionComplete: true,
        source: SOURCE,
        sourceJobId: `${item._board}:${item.id}`,
        postedAt: item.first_published || item.updated_at || null
    };
}

export default {
    name: 'greenhouse',
    label: SOURCE,

    isEnabled() {
        return greenhouseBoards.length
            ? { enabled: true }
            : { enabled: false, reason: 'No boards in src/config/sources.js → greenhouseBoards' };
    },

    async fetch({ http, log }) {
        const items = [];
        const completeScopes = [];
        const failures = [];

        for (const { token, company } of greenhouseBoards) {
            try {
                const data = await http.get(
                    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs`,
                    { params: { content: true } }
                );

                for (const job of data?.jobs || []) {
                    items.push({ ...job, _board: token, _company: company });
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
            log.warn(`Greenhouse: ${failures.length} boards failed`, failures);
        }

        return { items, completeScopes, partialFailures: failures };
    },

    normalize
};
