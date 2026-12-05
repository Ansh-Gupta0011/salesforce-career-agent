import mongoose from 'mongoose';
import { WORK_MODES } from './constants.js';

/*
 * Candidate profile. Skills live in the Skill collection
 * (one document per skill) so they can carry proficiency and evidence.
 */

const cvSchema = new mongoose.Schema({
    fileName: { type: String, trim: true },
    storagePath: { type: String, trim: true },
    mimeType: { type: String, enum: ['application/pdf'], default: 'application/pdf' },
    sizeBytes: { type: Number, min: 0, max: 5 * 1024 * 1024 },
    sha256: { type: String, match: /^[a-f0-9]{64}$/ },
    extractedText: { type: String, select: false },
    uploadedAt: { type: Date, default: Date.now }
}, { _id: false });

const candidateSchema = new mongoose.Schema({
    fullName: { type: String, trim: true, maxlength: 120 },
    email: {
        type: String,
        trim: true,
        lowercase: true,
        match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email address']
    },
    phone: { type: String, trim: true, maxlength: 20 },
    headline: { type: String, trim: true, default: 'Salesforce Developer', maxlength: 160 },
    currentRole: { type: String, trim: true, default: 'Salesforce Developer' },
    totalExperienceYears: { type: Number, required: true, min: 0, max: 50 },
    salesforceExperienceYears: { type: Number, min: 0, max: 50 },
    qualification: { type: String, trim: true },
    expectedCtc: {
        minLpa: { type: Number, min: 0 },
        maxLpa: { type: Number, min: 0 },
        currency: { type: String, default: 'INR' }
    },
    noticePeriodDays: { type: Number, min: 0, max: 180 },
    preferredLocations: {
        type: [{ type: String, trim: true }],
        default: []
    },
    preferredWorkModes: {
        type: [{ type: String, enum: WORK_MODES }],
        default: ['Onsite', 'Hybrid', 'Remote']
    },
    cv: cvSchema,
    isActive: { type: Boolean, default: true },
    profileVersion: { type: Number, default: 1 }
}, { timestamps: true });

candidateSchema.index({ isActive: 1 });

// expectedCtc is a nested object (not a single path), so validate it at document level.
candidateSchema.pre('validate', function validateCtc() {
    const { minLpa, maxLpa } = this.expectedCtc || {};

    if (minLpa != null && maxLpa != null && maxLpa < minLpa) {
        this.invalidate('expectedCtc', 'expectedCtc.maxLpa must be greater than or equal to minLpa');
    }
});

// Bump profileVersion whenever matching-relevant fields change,
// so the scheduler knows to recalculate job scores.
candidateSchema.pre('save', function bumpVersion() {
    const relevant = [
        'totalExperienceYears',
        'salesforceExperienceYears',
        'preferredLocations',
        'preferredWorkModes',
        'cv'
    ];

    if (!this.isNew && relevant.some(field => this.isModified(field))) {
        this.profileVersion += 1;
    }
});

export default mongoose.models.Candidate || mongoose.model('Candidate', candidateSchema);
