import fs from 'node:fs';
import path from 'node:path';

/*
 * Minimal structured logger.
 * Writes readable lines to the console and JSON lines to logs/app.log.
 */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const LOG_DIR = path.resolve(process.cwd(), 'logs');
const LOG_FILE = path.join(LOG_DIR, 'app.log');

const threshold = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;

let fileStream = null;

if (process.env.NODE_ENV !== 'test') {
    try {
        fs.mkdirSync(LOG_DIR, { recursive: true });
        fileStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
    } catch {
        fileStream = null;
    }
}

function serializeError(value) {
    if (value instanceof Error) {
        return { message: value.message, stack: value.stack };
    }

    return value;
}

function write(level, scope, message, meta) {
    if (LEVELS[level] < threshold) {
        return;
    }

    const entry = {
        time: new Date().toISOString(),
        level,
        scope,
        message,
        ...(meta ? { meta: serializeError(meta) } : {})
    };

    const line = `[${entry.time}] ${level.toUpperCase().padEnd(5)} ${scope}: ${message}`;
    const output = level === 'error' || level === 'warn' ? console.error : console.log;

    output(meta ? `${line} ${JSON.stringify(entry.meta)}` : line);
    fileStream?.write(`${JSON.stringify(entry)}\n`);
}

export function createLogger(scope = 'app') {
    return {
        debug: (message, meta) => write('debug', scope, message, meta),
        info: (message, meta) => write('info', scope, message, meta),
        warn: (message, meta) => write('warn', scope, message, meta),
        error: (message, meta) => write('error', scope, message, meta)
    };
}

export default createLogger;
