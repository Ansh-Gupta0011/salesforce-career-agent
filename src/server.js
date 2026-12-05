import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { createApp } from './app.js';
import { startScheduler, stopScheduler } from './services/scheduler/scheduler.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('server');

async function startServer() {
    await connectDatabase(env.MONGODB_URI);

    const app = createApp();

    const server = app.listen(env.PORT, '127.0.0.1', () => {
        const url = `http://localhost:${env.PORT}`;
        log.info(`Career Agent running at ${url}${process.env.SERVE_CLIENT === 'true' ? ' (dashboard included)' : ''}`);
    });

    // Daily automation; reloads whenever settings are saved.
    await startScheduler().catch(error => log.error('Scheduler failed to start', error));

    const shutdown = async signal => {
        log.info(`${signal} received, shutting down`);
        await stopScheduler().catch(() => {});
        server.close();
        await disconnectDatabase();
        process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

startServer();
