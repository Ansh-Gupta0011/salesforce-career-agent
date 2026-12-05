/*
 * What the Discovery Agent searches for. Edit freely; the Settings page
 * will manage these in Phase 8.
 */

export const searchConfig = {
    keywords: [
        'salesforce developer',
        'lwc developer',
        'salesforce apex developer'
    ],
    locations: ['Jaipur', 'Ajmer', 'India'],
    // Ignore postings older than this (search APIs only).
    maxDaysOld: 14,
    resultsPerQuery: 50
};

/*
 * Company job boards with public APIs. Add companies that hire
 * Salesforce developers in India and use Greenhouse or Lever.
 * The board token is the part after boards.greenhouse.io/ or jobs.lever.co/.
 *
 *   { token: 'examplecompany', company: 'Example Company' }
 */
export const greenhouseBoards = [];

export const leverCompanies = [];

/*
 * Job-alert senders read from Gmail. Set up alerts on each site for
 * "Salesforce Developer" (Jaipur / Remote / India) delivered to the
 * Gmail account you authorize.
 */
export const gmailAlertSenders = [
    'jobalerts-noreply@linkedin.com',
    'jobs-noreply@linkedin.com',
    'jobs-listings@linkedin.com',
    'naukri.com',
    'alert@indeed.com',
    'jobalerts@indeed.com',
    'donotreply@match.indeed.com'
];
