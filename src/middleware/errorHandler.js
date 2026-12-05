import mongoose from 'mongoose';
import { createLogger } from '../utils/logger.js';

const log = createLogger('http');

export function notFound(req, res) {
    res.status(404).json({
        success: false,
        message: `Route not found: ${req.method} ${req.originalUrl}`
    });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
    let status = error.status || error.statusCode || 500;
    let message = error.message || 'Internal server error';
    let details;

    if (error instanceof mongoose.Error.ValidationError) {
        status = 400;
        message = 'Validation failed';
        details = Object.values(error.errors).map(item => ({
            field: item.path,
            message: item.message
        }));
    } else if (error instanceof mongoose.Error.CastError) {
        status = 400;
        message = `Invalid value for ${error.path}`;
    } else if (error?.code === 11000) {
        status = 409;
        message = 'Duplicate record';
        details = error.keyValue;
    } else if (error?.type === 'entity.parse.failed') {
        status = 400;
        message = 'Malformed JSON body';
    }

    if (status >= 500) {
        log.error(`${req.method} ${req.originalUrl} failed`, error);
    }

    res.status(status).json({
        success: false,
        message: status >= 500 && process.env.NODE_ENV === 'production'
            ? 'Internal server error'
            : message,
        ...(details ? { details } : {})
    });
}
