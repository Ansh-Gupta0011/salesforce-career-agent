/*
 * Baseline candidate profile from the project spec.
 * Used by the seed script and as a fallback when the database
 * profile isn't available (e.g. the /api/jobs/score endpoint in tests).
 */

export const baselineProfile = {
    headline: 'Salesforce Developer',
    currentRole: 'Salesforce Developer',
    totalExperienceYears: 1.8,
    salesforceExperienceYears: 1.8,
    qualification: 'MCA',
    expectedCtc: { minLpa: 5, maxLpa: 6, currency: 'INR' },
    preferredLocations: ['Jaipur', 'Ajmer', 'Remote India'],
    preferredWorkModes: ['Onsite', 'Hybrid', 'Remote'],
    profileVersion: 0
};

// [name, category, aliases]
export const baselineSkills = [
    ['Salesforce Platform', 'Salesforce Platform', ['salesforce', 'force.com']],
    ['Apex', 'Programming', ['apex']],
    ['Lightning Web Components', 'Frontend', ['lwc', 'lightning web components']],
    ['JavaScript', 'Programming', ['javascript', 'js']],
    ['SOQL', 'Data', ['soql']],
    ['Apex Triggers', 'Programming', ['apex trigger', 'triggers']],
    ['Batch Apex', 'Programming', ['batch apex', 'database.batchable']],
    ['Queueable Apex', 'Programming', ['queueable', 'queueable apex']],
    ['Future Methods', 'Programming', ['future method', '@future']],
    ['REST API Integration', 'Integration', ['rest api', 'restful api', 'api integration']],
    ['Aura Components', 'Frontend', ['aura', 'aura components']],
    ['Visualforce', 'Frontend', ['visualforce', 'vf pages']],
    ['Salesforce Flow', 'Automation', ['flow', 'flow builder', 'salesforce flow']],
    ['Postman', 'Tools', ['postman']],
    ['Git', 'DevOps', ['git', 'github', 'bitbucket']],
    ['VS Code', 'Tools', ['vs code', 'visual studio code']],
    ['Data Migration', 'Data', ['data migration', 'data loader']],
    ['Salesforce Deployments', 'DevOps', ['change sets', 'deployment', 'sfdx', 'salesforce cli']]
];
