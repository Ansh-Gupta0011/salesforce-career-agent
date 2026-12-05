import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDatabase } from '../config/database.js';
import { Job } from '../models/index.js';
import { buildFingerprint, canonicalizeUrl } from '../models/Job.js';

/*
 * Adds the new Phase 1 fields to jobs saved before the schema upgrade:
 * canonicalUrl, fingerprint, firstSeenAt, lastSeenAt, isActive, recommendation.
 *
 * Dry run by default (prints what would change, writes nothing):
 *   npm run backfill
 * Apply:
 *   npm run backfill -- --apply
 */

const apply = process.argv.includes('--apply');

async function backfill() {
    await connectDatabase(env.MONGODB_URI);

    const jobs = await Job.collection
        .find({ $or: [{ canonicalUrl: { $exists: false } }, { fingerprint: { $exists: false } }] })
        .toArray();

    const operations = jobs.map(job => ({
        updateOne: {
            filter: { _id: job._id },
            update: {
                $set: {
                    canonicalUrl: canonicalizeUrl(job.jobUrl),
                    fingerprint: buildFingerprint(job),
                    firstSeenAt: job.firstSeenAt || job.createdAt || new Date(),
                    lastSeenAt: job.lastSeenAt || job.updatedAt || new Date(),
                    isActive: job.isActive ?? true,
                    recommendation: job.recommendation || 'Pending'
                }
            }
        }
    }));

    const fingerprints = new Map();

    for (const job of jobs) {
        const key = buildFingerprint(job);
        fingerprints.set(key, (fingerprints.get(key) || 0) + 1);
    }

    const possibleDuplicates = [...fingerprints.values()].filter(count => count > 1).length;

    console.log({
        mode: apply ? 'APPLY' : 'DRY RUN',
        jobsNeedingBackfill: jobs.length,
        possibleDuplicateGroups: possibleDuplicates,
        sample: operations[0]?.updateOne.update.$set
    });

    if (apply && operations.length) {
        const result = await Job.bulkWrite(operations, { ordered: false });
        console.log({ modified: result.modifiedCount });
    }

    await mongoose.disconnect();
}

backfill().catch(async error => {
    console.error('Backfill failed:', error.message);
    await mongoose.disconnect();
    process.exitCode = 1;
});
