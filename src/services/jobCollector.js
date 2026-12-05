
import axios from 'axios';
import * as cheerio from 'cheerio';

const SALESFORCE_JOBS_URL =
    'https://a.sfdcstatic.com/digital/xsf/careers/prod/jobs_2.json';

const SALESFORCE_BACKUP_URL =
    'https://a.sfdcstatic.com/digital/xsf/careers/prod/jobs_2_backup.json';

// Convert HTML descriptions into readable plain text.
function cleanDescription(html = '') {
    const $ = cheerio.load(html);

    $('script, style').remove();

    return $.text()
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Confirm that the job belongs to India.
function isIndiaJob(job) {
    const countries = job.Countries || [];

    const countryList = Array.isArray(countries)
        ? countries
        : [countries];

    const hasIndiaCountry = countryList.some(country =>
        String(country).trim().toLowerCase() === 'india'
    );

    const primaryLocation = String(
        job.Job_Requisition_Primary_Location || ''
    ).trim().toLowerCase();

    return hasIndiaCountry || primaryLocation.startsWith('india -');
}

// Normalize Salesforce's JSON record into our application format.
function normalizeJob(job) {
    const title = String(job.Job_Posting_Title || '').trim();
    const jobUrl = String(job.External_Job_Posting_Site || '').trim();
    const description = cleanDescription(job.Job_Description || '');

    if (!title || !jobUrl) {
        return null;
    }

    return {
        title,
        company: 'Salesforce',
        location:
            job.Job_Requisition_Primary_Location || 'Not specified',
        jobUrl,
        description,
        experience: 'Not specified',
        salary: 'Not disclosed',
        source: 'Salesforce Careers',
        postedAt: job.External_Job_Posting_Start_Date
            ? new Date(job.External_Job_Posting_Start_Date)
            : null
    };
}

// Download the official Salesforce jobs feed.
async function fetchSalesforceJobs() {
    const urls = [
        SALESFORCE_JOBS_URL,
        SALESFORCE_BACKUP_URL
    ];

    let lastError;

    for (const url of urls) {
        try {
            console.log(`Fetching Salesforce jobs: ${url}`);

            const response = await axios.get(url, {
                timeout: 30000,
                headers: {
                    'User-Agent': 'Mozilla/5.0 CareerAgent/1.0',
                    'Accept': 'application/json'
                }
            });

            const entries = response.data?.Report_Entry;

            if (!Array.isArray(entries)) {
                throw new Error(
                    'Invalid Salesforce jobs response: Report_Entry missing'
                );
            }

            console.log(
                `Successfully downloaded ${entries.length} Salesforce records`
            );

            return entries;

        } catch (error) {
            lastError = error;

            console.error(
                `Failed to fetch ${url}:`,
                error.message
            );
        }
    }

    throw lastError || new Error('Unable to fetch Salesforce jobs');
}

export async function collectJobs() {
    console.log('Starting Salesforce job collection...');

    const entries = await fetchSalesforceJobs();

    const indiaJobs = entries.filter(isIndiaJob);

    console.log(`Total Salesforce jobs: ${entries.length}`);
    console.log(`India jobs identified: ${indiaJobs.length}`);

    const normalizedJobs = indiaJobs
        .map(normalizeJob)
        .filter(Boolean);

    // Remove duplicate application URLs.
    const uniqueJobs = [
        ...new Map(
            normalizedJobs.map(job => [job.jobUrl, job])
        ).values()
    ];

    console.log(
        `Unique India jobs collected: ${uniqueJobs.length}`
    );

    return uniqueJobs;
}
