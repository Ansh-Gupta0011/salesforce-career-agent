import mongoose from 'mongoose';
import { createLogger } from '../utils/logger.js';

const log = createLogger('database');

const READY_STATES = ['disconnected', 'connected', 'connecting', 'disconnecting'];

// Signature unchanged: existing callers (collectJobs.js) keep working.
export async function connectDatabase(uri = process.env.MONGODB_URI) {
    try {
        await mongoose.connect(uri, {
            serverSelectionTimeoutMS: 10000
        });
        log.info('MongoDB connected successfully');
    } catch (error) {
        log.error(`MongoDB connection failed: ${error.message}`);
        process.exit(1);
    }
}

export async function disconnectDatabase() {
    await mongoose.disconnect();
}

export function databaseStatus() {
    return READY_STATES[mongoose.connection.readyState] || 'unknown';
}
