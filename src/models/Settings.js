import mongoose from 'mongoose';

/*
 * User-editable settings (one document, key "global"). Anything not set here
 * falls back to the .env defaults — see services/settings.js.
 * Secrets (API keys, OAuth) are NEVER stored here; they stay in .env.
 */

const settingsSchema = new mongoose.Schema({
    key: { type: String, default: 'global', unique: true },
    outreach: {
        mode: { type: String, enum: ['draft', 'auto'] },
        dailyCap: { type: Number, min: 0, max: 50 },
        sendWindow: { type: String, match: /^\d{2}:\d{2}-\d{2}:\d{2}$/ },
        minScore: { type: Number, min: 0, max: 100 },
        recommendations: { type: [String], default: undefined },
        followUpDays: { type: Number, min: 2, max: 30 },
        companyCooldownDays: { type: Number, min: 1, max: 365 }
    },
    search: {
        keywords: { type: [String], default: undefined },
        locations: { type: [String], default: undefined },
        maxDaysOld: { type: Number, min: 1, max: 60 }
    },
    llm: {
        maxCallsPerRun: { type: Number, min: 0, max: 2000 }
    },
    watch: {
        enabled: Boolean,
        notifyDesktop: Boolean,
        notifyEmail: Boolean
    },
    scheduler: {
        enabled: Boolean,
        discovery: String,
        analysis: String,
        outreach: String,
        replies: String
    }
}, { timestamps: true });

export default mongoose.models.Settings || mongoose.model('Settings', settingsSchema);
