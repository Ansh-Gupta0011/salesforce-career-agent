import mongoose from 'mongoose';
import { OUTREACH_STATUSES, OUTREACH_TYPES, REPLY_CLASSIFICATIONS } from './constants.js';

/*
 * One email (initial or follow-up) to one HR contact about one job.
 * The unique index on (job, toEmail, type) guarantees the agent can
 * never send the same email twice, even if a run is retried.
 */

const outreachSchema = new mongoose.Schema({
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true },
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'Application' },
    hrContact: { type: mongoose.Schema.Types.ObjectId, ref: 'HRContact', required: true },
    companyName: { type: String, required: true, trim: true },
    toEmail: { type: String, required: true, trim: true, lowercase: true },
    type: { type: String, enum: OUTREACH_TYPES, default: 'initial' },
    mode: { type: String, enum: ['draft', 'auto'], required: true },
    status: { type: String, enum: OUTREACH_STATUSES, default: 'queued' },
    subject: { type: String, required: true, maxlength: 200 },
    bodyText: { type: String, required: true, maxlength: 5000 },
    attachments: [{
        _id: false,
        fileName: String,
        sha256: String
    }],
    validation: {
        passed: { type: Boolean, default: false },
        unsupportedClaims: { type: [String], default: [] },
        checkedAt: Date
    },
    gmail: {
        messageId: String,
        threadId: String,
        draftId: String,
        labelId: String,
        // RFC 822 Message-ID header, used for In-Reply-To on the follow-up.
        rfcMessageId: String
    },
    // Calendar day in the configured timezone (daily cap accounting).
    dayKey: { type: String, index: true },
    contactSource: String,
    scheduledFor: Date,
    sentAt: Date,
    error: String,
    reply: {
        receivedAt: Date,
        classification: { type: String, enum: REPLY_CLASSIFICATIONS },
        snippet: { type: String, maxlength: 500 }
    },
    notifiedAt: Date // hourly watch told the user this draft is ready
}, { timestamps: true });

outreachSchema.index({ job: 1, toEmail: 1, type: 1 }, { unique: true });
outreachSchema.index({ status: 1, scheduledFor: 1 });
outreachSchema.index({ companyName: 1, sentAt: -1 });
outreachSchema.index({ 'gmail.threadId': 1 }, { sparse: true });

export default mongoose.models.Outreach || mongoose.model('Outreach', outreachSchema);
