import mongoose from 'mongoose';
import { APPLICATION_CHANNELS, APPLICATION_STATUSES } from './constants.js';

/*
 * One application per job. Status changes are appended to
 * statusHistory so the tracker can show a timeline.
 */

const recruiterSchema = new mongoose.Schema({
    name: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, trim: true },
    linkedinUrl: { type: String, trim: true }
}, { _id: false });

const interviewSchema = new mongoose.Schema({
    round: { type: String, trim: true },
    scheduledAt: { type: Date, required: true },
    mode: { type: String, enum: ['Phone', 'Video', 'Onsite', 'Other'], default: 'Video' },
    outcome: { type: String, enum: ['Pending', 'Passed', 'Failed', 'Cancelled'], default: 'Pending' },
    notes: { type: String, maxlength: 2000 }
}, { timestamps: true });

const statusEventSchema = new mongoose.Schema({
    status: { type: String, enum: APPLICATION_STATUSES, required: true },
    at: { type: Date, default: Date.now },
    source: { type: String, enum: ['user', 'agent'], default: 'user' },
    note: String
}, { _id: false });

const applicationSchema = new mongoose.Schema({
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, unique: true },
    candidate: { type: mongoose.Schema.Types.ObjectId, ref: 'Candidate', required: true },
    status: { type: String, enum: APPLICATION_STATUSES, default: 'New' },
    channel: { type: String, enum: APPLICATION_CHANNELS },
    appliedAt: Date,
    recruiter: recruiterSchema,
    interviews: { type: [interviewSchema], default: [] },
    nextFollowUpAt: Date,
    followUpCount: { type: Number, default: 0, min: 0 },
    notes: { type: String, maxlength: 5000 },
    statusHistory: { type: [statusEventSchema], default: [] }
}, { timestamps: true });

applicationSchema.pre('save', function trackStatus() {
    if (this.isNew || this.isModified('status')) {
        this.statusHistory.push({
            status: this.status,
            source: this.$locals.statusSource || 'user',
            note: this.$locals.statusNote
        });

        if (this.status === 'Applied' && !this.appliedAt) {
            this.appliedAt = new Date();
        }
    }
});

applicationSchema.index({ status: 1, updatedAt: -1 });
applicationSchema.index({ nextFollowUpAt: 1 }, { sparse: true });

export default mongoose.models.Application || mongoose.model('Application', applicationSchema);
