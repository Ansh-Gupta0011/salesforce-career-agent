import {
    htmlToText,
    inferEmploymentType,
    inferWorkMode,
    isIndiaLocation
} from './normalize.js';

/*
 * Salesforce's own careers feed (public JSON published on their CDN).
 * The feed is the complete listing, so jobs missing from a successful
 * run are marked closed (authoritative source).
 */

const FEED_URLS = [
    'https://a.sfdcstatic.com/digital/xsf/careers/prod/jobs_2.json',
    'https://a.sfdcstatic.com/digital/xsf/careers/prod/jobs_2_backup.json'
];

export const SOURCE = 'Salesforce Careers';

function isIndiaJob(entry) {
    const countries = [].concat(entry.Countries || []);

    return countries.some(country => String(country).trim().toLowerCase() === 'india')
        || String(entry.Job_Requisition_Primary_Location || '').trim().toLowerCase().startsWith('india -')
        || (!countries.length && isIndiaLocation(entry.Job_Requisition_Primary_Location));
}

function splitLocations(value = '') {
    return String(value)
        .split(';')
        .map(item => item.trim())
        .filter(Boolean);
}

export function normalize(entry) {
    const title = String(entry.Job_Posting_Title || '').trim();
    const description = htmlToText(entry.Job_Description || '');
    const location = String(entry.Job_Requisition_Primary_Location || 'Not specified').trim();

    return {
        title,
        company: 'Salesforce',
        companyDomain: 'salesforce.com',
        location,
        additionalLocations: splitLocations(entry.Job_Requisition_Additional_Locations),
        jobUrl: String(entry.External_Job_Posting_Site || '').trim(),
        description,
        descriptionComplete: true,
        source: SOURCE,
        sourceJobId: entry.Job_Requisition_Ref_ID ? String(entry.Job_Requisition_Ref_ID) : undefined,
        postedAt: entry.External_Job_Posting_Start_Date || null,
        applicationDeadline: entry.External_Job_Posting_End_Date || null,
        employmentType: entry.Employee_Type === 'Temporary'
            ? 'Temporary'
            : inferEmploymentType(entry.Time_Type),
        workMode: inferWorkMode({ title, location, description })
    };
}

export default {
    name: 'salesforce',
    label: SOURCE,

    isEnabled() {
        return { enabled: true };
    },

    async fetch({ http, log }) {
        let lastError;

        for (const url of FEED_URLS) {
            try {
                const data = await http.get(url, { timeout: 60000 });
                const entries = data?.Report_Entry;

                if (!Array.isArray(entries)) {
                    throw new Error('Report_Entry missing from feed');
                }

                const india = entries.filter(isIndiaJob);
                log.info(`Salesforce feed: ${entries.length} total, ${india.length} in India`);

                return {
                    items: india,
                    // Complete listing: unseen Salesforce Careers jobs can be closed.
                    completeScopes: [{ source: SOURCE }]
                };
            } catch (error) {
                lastError = error;
                log.warn(`Salesforce feed failed: ${error.message}`);
            }
        }

        throw lastError;
    },

    normalize
};
