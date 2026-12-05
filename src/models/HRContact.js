import mongoose from 'mongoose';
import { EMAIL_VERIFICATION_STATUSES, HR_CONTACT_SOURCES } from './constants.js';

/*
 * HR / recruiting contact discovered by the Contact Resolver.
 * Only contacts with source job_description / careers_page, or a
 * verification status of "valid", are eligible for auto-send.
 */

const hrContactSchema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true,
        match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email address']
    },
    name: { type: String, trim: true },
    companyName: { type: String, required: true, trim: true },
    domain: { type: String, required: true, trim: true, lowercase: true },
    isRoleAddress: { type: Boolean, default: true },
    source: { type: String, enum: HR_CONTACT_SOURCES, required: true },
    sourceUrl: { type: String, trim: true },
    sourceConfidence: { type: Number, min: 0, max: 100 },
    verification: {
        status: { type: String, enum: EMAIL_VERIFICATION_STATUSES, default: 'unverified' },
        provider: String,
        checkedAt: Date
    },
    doNotContact: { type: Boolean, default: false },
    bounceCount: { type: Number, default: 0, min: 0 },
    lastContactedAt: Date
}, { timestamps: true });

hrContactSchema.virtual('autoSendEligible').get(function autoSendEligible() {
    if (this.doNotContact || this.bounceCount > 0) {
        return false;
    }

    if (this.source === 'job_description' || this.source === 'careers_page' || this.source === 'manual') {
        return true;
    }

    return this.source === 'hunter'
        && this.verification?.status === 'valid'
        && (this.sourceConfidence ?? 0) >= 80;
});

hrContactSchema.index({ domain: 1 });
hrContactSchema.index({ companyName: 1 });

export default mongoose.models.HRContact || mongoose.model('HRContact', hrContactSchema);
