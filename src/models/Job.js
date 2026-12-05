import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {
    CONFIDENCE_LEVELS,
    EMPLOYMENT_TYPES,
    RECOMMENDATIONS,
    ROLE_CATEGORIES,
    SENIORITY_LEVELS,
    WORK_MODES
} from './constants.js';

/*
 * Normalized job record.
 *
 * Backward compatible with the original schema: title, company, location,
 * jobUrl, description, experience, salary, matchScore, source, status and
 * postedAt keep their names and meaning. Everything else is additive.
 */

// ---------- helpers ----------

// Only strip parameters that are clearly tracking-related.
const TRACKING_PARAMS = /^(utm_\w+|gclid|fbclid|trk|trackingid|refid)$/i;

export function canonicalizeUrl(rawUrl = '') {
    try {
        const url = new URL(String(rawUrl).trim());

        url.hash = '';
        url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');

        for (const key of [...url.searchParams.keys()]) {
            if (TRACKING_PARAMS.test(key)) {
                url.searchParams.delete(key);
            }
        }

        url.searchParams.sort();

        const pathname = url.pathname.replace(/\/+$/, '') || '/';

        return `${url.protocol}//${url.hostname}${pathname}${url.search}`;
    } catch {
        return String(rawUrl).trim();
    }
}

export function buildFingerprint({ company = '', title = '', location = '' }) {
    const normalized = [company, title, location]
        .map(value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
        .join('|');

    return crypto.createHash('sha1').update(normalized).digest('hex');
}

// ---------- sub-schemas ----------

const experienceRequirementSchema = new mongoose.Schema({
    overallMinYears: { type: Number, min: 0, max: 40, default: null },
    overallMaxYears: { type: Number, min: 0, max: 40, default: null },
    salesforceMinYears: { type: Number, min: 0, max: 40, default: null },
    // Every experience statement found (required and preferred), for evidence.
    otherRequirements: [{
        _id: false,
        kind: {
            type: String,
            enum: ['overall', 'salesforce', 'hands_on_salesforce', 'cloud_specific', 'development', 'client_facing', 'leadership', 'other']
        },
        minYears: Number,
        maxYears: Number,
        required: Boolean,
        section: String,
        evidence: String
    }],
    confidence: { type: String, enum: CONFIDENCE_LEVELS, default: 'Unverified' },
    evidence: { type: String, maxlength: 1000 }
}, { _id: false });

const skillRequirementsSchema = new mongoose.Schema({
    mandatory: { type: [String], default: [] },
    preferred: { type: [String], default: [] },
    optional: { type: [String], default: [] },
    mentioned: { type: [String], default: [] }
}, { _id: false });

const analysisSchema = new mongoose.Schema({
    roleCategory: { type: String, enum: ROLE_CATEGORIES },
    seniority: { type: String, enum: SENIORITY_LEVELS, default: 'Unknown' },
    isSalesforceRelevant: Boolean,
    isDevelopmentRole: Boolean,
    matchedMandatorySkills: { type: [String], default: [] },
    matchedPreferredSkills: { type: [String], default: [] },
    missingMandatorySkills: { type: [String], default: [] },
    missingPreferredSkills: { type: [String], default: [] },
    breakdown: {
        skills: { type: Number, min: 0, max: 40 },
        title: { type: Number, min: 0, max: 25 },
        location: { type: Number, min: 0, max: 15 },
        experience: { type: Number, min: 0, max: 20 }
    },
    hardRuleTriggered: String,
    experienceBand: { type: String, enum: ['Strong', 'Possible', 'Stretch', 'Not Suitable', 'Unverified'] },
    reasons: { type: [String], default: [] },
    explanation: String,
    llmUsed: { type: Boolean, default: false },
    llmStatus: {
        type: String,
        enum: ['disabled', 'used', 'skipped_ineligible', 'skipped_budget', 'failed']
    },
    llm: {
        experienceAgreement: {
            type: String,
            enum: ['agree', 'llm_higher', 'llm_lower', 'llm_only', 'det_only', 'llm_unverified']
        },
        roleAgreement: { type: String, enum: ['agree', 'differ'] },
        skillChanges: Number,
        rejectedClaims: Number,
        notes: { type: [String], default: undefined }
    },
    redFlags: { type: [String], default: undefined },
    responsibilitiesSummary: String,
    analyzerVersion: String,
    candidateProfileVersion: Number,
    analyzedAt: Date
}, { _id: false });

// ---------- main schema ----------

const jobSchema = new mongoose.Schema({
    // Original fields (unchanged meaning)
    title: { type: String, required: true, trim: true },
    company: { type: String, required: true, trim: true },
    location: { type: String, default: 'Not specified' },
    jobUrl: { type: String, required: true, unique: true },
    description: { type: String, default: '' },
    experience: { type: String, default: 'Not specified' },
    salary: { type: String, default: 'Not disclosed' },
    matchScore: { type: Number, default: 0, min: 0, max: 100 },
    source: { type: String, default: 'Unknown' },
    status: {
        type: String,
        enum: ['new', 'shortlisted', 'applied', 'rejected'],
        default: 'new'
    },
    postedAt: Date,

    // Normalization and dedupe
    canonicalUrl: { type: String },
    fingerprint: { type: String },
    sourceJobId: { type: String, trim: true },
    companyDomain: { type: String, trim: true, lowercase: true },
    // Every source this job has been seen on (cross-source dedupe merges here).
    sources: [{
        _id: false,
        source: { type: String, required: true },
        sourceJobId: String,
        url: String,
        firstSeenAt: { type: Date, default: Date.now },
        lastSeenAt: { type: Date, default: Date.now }
    }],
    additionalLocations: { type: [String], default: [] },
    // false when the source only gives a snippet (Adzuna, Jooble, Gmail alerts).
    descriptionComplete: { type: Boolean, default: true },
    descriptionHash: String,
    // Set when the job is new or its description changed; cleared by the analyzer (Phase 3).
    needsAnalysis: { type: Boolean, default: true },

    // Structured details
    workMode: { type: String, enum: WORK_MODES, default: 'Unknown' },
    employmentType: { type: String, enum: EMPLOYMENT_TYPES, default: 'Unknown' },
    salaryRange: {
        minLpa: Number,
        maxLpa: Number,
        currency: { type: String, default: 'INR' }
    },
    applicationDeadline: Date,
    contactEmails: {
        type: [{ type: String, lowercase: true, trim: true }],
        default: []
    },
    // Last HR-contact lookup, so paid lookups aren't repeated every day.
    contactResolution: {
        status: { type: String, enum: ['found', 'none'] },
        email: String,
        tier: String,
        tried: { type: [String], default: undefined },
        checkedAt: Date
    },
    // User chose not to pursue this job (hidden from Ready to Apply / outreach).
    dismissedAt: Date,

    // Intelligence results
    requiredExperience: experienceRequirementSchema,
    skills: skillRequirementsSchema,
    recommendation: { type: String, enum: RECOMMENDATIONS, default: 'Pending' },
    analysis: analysisSchema,
    // Cached LLM extraction. Reused while promptVersion and descriptionHash
    // match, so profile changes re-score jobs without new LLM calls.
    llmAnalysis: {
        provider: String,
        model: String,
        promptVersion: String,
        descriptionHash: String,
        extractedAt: Date,
        facts: mongoose.Schema.Types.Mixed,
        usage: { inputTokens: Number, outputTokens: Number },
        durationMs: Number,
        error: String,
        errorAt: Date
    },

    // Lifecycle
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    isActive: { type: Boolean, default: true },
    closedAt: Date,
    closedReason: { type: String, enum: ['removed_from_source', 'deadline_passed', 'stale', 'manual'] },
    notifiedAt: Date // hourly watch told the user about this match
}, { timestamps: true });

jobSchema.pre('validate', function deriveKeys() {
    if (this.jobUrl && (!this.canonicalUrl || this.isModified('jobUrl'))) {
        this.canonicalUrl = canonicalizeUrl(this.jobUrl);
    }

    if (!this.fingerprint || this.isModified('title') || this.isModified('company') || this.isModified('location')) {
        this.fingerprint = buildFingerprint(this);
    }
});

jobSchema.index({ canonicalUrl: 1 });
jobSchema.index({ fingerprint: 1 });
jobSchema.index({ source: 1, sourceJobId: 1 }, { sparse: true });
jobSchema.index({ recommendation: 1, matchScore: -1 });
jobSchema.index({ isActive: 1, lastSeenAt: -1 });
jobSchema.index({ company: 1 });
jobSchema.index({ postedAt: -1 });
jobSchema.index({ needsAnalysis: 1 });
jobSchema.index({ 'sources.source': 1, 'sources.sourceJobId': 1 });

export default mongoose.models.Job || mongoose.model('Job', jobSchema);
