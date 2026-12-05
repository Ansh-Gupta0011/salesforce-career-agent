import { searchConfig } from '../config/sources.js';
import {
    cleanInline,
    htmlToText,
    inferEmploymentType,
    isSalesforceRelated,
    lpaFromAnnualInr
} from './normalize.js';

/*
 * Adzuna Jobs API (https://developer.adzuna.com).
 * Free tier; India endpoint. Descriptions are truncated snippets,
 * so jobs are flagged descriptionComplete=false.
 */

export const SOURCE = 'Adzuna';
const BASE_URL = 'https://api.adzuna.com/v1/api/jobs/in/search/1';

export function normalize(item) {
    const title = cleanInline(item.title);
    const description = htmlToText(item.description);

    if (!isSalesforceRelated(title, description)) {
        return null;
    }

    const salaryPredicted = String(item.salary_is_predicted) === '1';
    const minLpa = salaryPredicted ? undefined : lpaFromAnnualInr(item.salary_min);
    const maxLpa = salaryPredicted ? undefined : lpaFromAnnualInr(item.salary_max);

    return {
        title,
        company: cleanInline(item.company?.display_name) || 'Unknown',
        location: cleanInline(item.location?.display_name) || 'India',
        jobUrl: item.redirect_url,
        description,
        descriptionComplete: false,
        source: SOURCE,
        sourceJobId: item.id ? String(item.id) : undefined,
        postedAt: item.created || null,
        employmentType: inferEmploymentType(`${item.contract_time || ''} ${item.contract_type || ''}`),
        salary: minLpa || maxLpa ? `${minLpa ?? '?'}–${maxLpa ?? '?'} LPA` : 'Not disclosed',
        salaryRange: minLpa || maxLpa ? { minLpa, maxLpa, currency: 'INR' } : undefined
    };
}

export default {
    name: 'adzuna',
    label: SOURCE,

    isEnabled(env) {
        return env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY
            ? { enabled: true }
            : { enabled: false, reason: 'ADZUNA_APP_ID / ADZUNA_APP_KEY not set' };
    },

    async fetch({ http, env, log, search = searchConfig }) {
        const items = [];
        const failures = [];

        for (const what of search.keywords) {
            for (const where of search.locations) {
                try {
                    const data = await http.get(BASE_URL, {
                        params: {
                            app_id: env.ADZUNA_APP_ID,
                            app_key: env.ADZUNA_APP_KEY,
                            what,
                            where,
                            max_days_old: search.maxDaysOld,
                            results_per_page: search.resultsPerQuery || 50,
                            'content-type': 'application/json'
                        }
                    });

                    items.push(...(data?.results || []));
                } catch (error) {
                    failures.push(`${what} @ ${where}: ${error.message}`);
                }
            }
        }

        if (failures.length) {
            log.warn(`Adzuna: ${failures.length} queries failed`, failures);
        }

        if (!items.length && failures.length) {
            throw new Error(`All Adzuna queries failed. First: ${failures[0]}`);
        }

        return { items, partialFailures: failures };
    },

    normalize
};
