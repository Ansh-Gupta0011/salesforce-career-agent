import mongoose from 'mongoose';
import { AGENT_NAMES, EXECUTION_STATUSES } from './constants.js';

/*
 * Audit log for every agent run (cron or manual).
 * Records older than 180 days are removed automatically (TTL index).
 */

const executionErrorSchema = new mongoose.Schema({
    message: { type: String, required: true },
    stack: String,
    context: mongoose.Schema.Types.Mixed,
    at: { type: Date, default: Date.now }
}, { _id: false });

const agentExecutionSchema = new mongoose.Schema({
    agent: { type: String, enum: AGENT_NAMES, required: true },
    trigger: { type: String, enum: ['cron', 'manual', 'api'], default: 'manual' },
    status: { type: String, enum: EXECUTION_STATUSES, default: 'running' },
    params: mongoose.Schema.Types.Mixed,
    stats: { type: mongoose.Schema.Types.Mixed, default: {} },
    failures: { type: [executionErrorSchema], default: [] },
    startedAt: { type: Date, default: Date.now },
    finishedAt: Date,
    durationMs: Number
}, { timestamps: true });

agentExecutionSchema.methods.finish = async function finish(status, stats = {}) {
    this.status = status;
    this.stats = { ...this.stats, ...stats };
    this.finishedAt = new Date();
    this.durationMs = this.finishedAt - this.startedAt;
    return this.save();
};

agentExecutionSchema.methods.recordError = function recordError(error, context) {
    this.failures.push({
        message: error?.message || String(error),
        stack: error?.stack,
        context
    });
};

agentExecutionSchema.index({ agent: 1, startedAt: -1 });
agentExecutionSchema.index({ startedAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

export default mongoose.models.AgentExecution || mongoose.model('AgentExecution', agentExecutionSchema);
