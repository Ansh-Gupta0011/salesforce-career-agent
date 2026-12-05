/*
 * Shared enums used by models, services and the dashboard.
 * Keep these as the single source of truth.
 */

export const ROLE_CATEGORIES = [
    'Salesforce Developer',
    'Salesforce Engineer',
    'LWC Developer',
    'Salesforce Technical Consultant',
    'Salesforce Administrator',
    'Salesforce Architect',
    'Salesforce Technical Lead',
    'Salesforce Manager',
    'Salesforce Customer Success',
    'Non-Salesforce Role',
    'Other'
];

export const SENIORITY_LEVELS = [
    'Junior',
    'Associate',
    'Mid-Level',
    'Senior',
    'Lead',
    'Architect',
    'Manager',
    'Director',
    'Unknown'
];

export const RECOMMENDATIONS = [
    'Strong Match',
    'Possible Match',
    'Stretch Role',
    'Low Match',
    'Not Suitable',
    'Pending'
];

export const WORK_MODES = ['Onsite', 'Hybrid', 'Remote', 'Unknown'];

export const EMPLOYMENT_TYPES = [
    'Full-time',
    'Part-time',
    'Contract',
    'Internship',
    'Temporary',
    'Unknown'
];

export const CONFIDENCE_LEVELS = ['High', 'Medium', 'Low', 'Unverified'];

export const APPLICATION_STATUSES = [
    'New',
    'Shortlisted',
    'Applied',
    'Interview Scheduled',
    'Selected',
    'Rejected',
    'On Hold'
];

export const APPLICATION_CHANNELS = ['Email', 'Portal', 'Referral', 'Other'];

export const SKILL_PROFICIENCY = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];

export const SKILL_CATEGORIES = [
    'Salesforce Platform',
    'Programming',
    'Frontend',
    'Integration',
    'Automation',
    'DevOps',
    'Tools',
    'Data',
    'Other'
];

export const HR_CONTACT_SOURCES = ['job_description', 'careers_page', 'hunter', 'pattern', 'manual'];

export const EMAIL_VERIFICATION_STATUSES = ['valid', 'invalid', 'accept_all', 'unknown', 'unverified'];

export const OUTREACH_TYPES = ['initial', 'follow_up'];

export const OUTREACH_STATUSES = [
    'queued',
    'drafted',
    'sent',
    'failed',
    'bounced',
    'replied',
    'cancelled'
];

export const REPLY_CLASSIFICATIONS = [
    'interview',
    'rejection',
    'more_info',
    'auto_reply',
    'other'
];

export const AGENT_NAMES = [
    'discovery',
    'analyzer',
    'matcher',
    'recommender',
    'tracking',
    'career',
    'outreach',
    'reply_sync',
    'contact_resolver'
];

export const EXECUTION_STATUSES = ['running', 'success', 'partial', 'failed'];
