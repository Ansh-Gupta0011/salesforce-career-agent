import Job, { buildFingerprint, canonicalizeUrl } from '../../models/Job.js';
import { hashText } from '../../collectors/normalize.js';

/*
 * Persistence + dedupe for discovered jobs.
 *
 * Identity rules (same job):
 *   1. same source + sourceJobId (also checks the merged `sources` list)
 *   2. same canonical URL, or same raw jobUrl (legacy records)
 * Cross-source rule (same job listed on another site):
 *   3. same fingerprint (company|title|location) from a DIFFERENT source,
 *      seen in the last 45 days, company known.
 *
 * Same-source jobs with the same fingerprint are NOT merged: Salesforce posts
 * several identical-looking requisitions (e.g. JR347355 and JR362083).
 */

const CROSS_SOURCE_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;

const PRIMARY_FIELDS = [
    'title', 'location', 'additionalLocations', 'postedAt', 'applicationDeadline',
    'employmentType', 'companyDomain', 'salaryRange'
];

function sameValue(a, b) {
    if (a instanceof Date || b instanceof Date) {
        return (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);
    }

    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export async function findExisting(job, now = new Date()) {
    const canonicalUrl = canonicalizeUrl(job.jobUrl);
    const identity = [{ canonicalUrl }, { jobUrl: job.jobUrl }];

    if (job.sourceJobId) {
        identity.push({ source: job.source, sourceJobId: job.sourceJobId });
        identity.push({ sources: { $elemMatch: { source: job.source, sourceJobId: job.sourceJobId } } });
    }

    const existing = await Job.findOne({ $or: identity });

    if (existing) {
        return { existing, matchedBy: 'identity' };
    }

    if (!job.company || job.company === 'Unknown') {
        return null;
    }

    const crossSource = await Job.findOne({
        fingerprint: buildFingerprint(job),
        source: { $ne: job.source },
        'sources.source': { $ne: job.source },
        lastSeenAt: { $gte: new Date(now.getTime() - CROSS_SOURCE_WINDOW_MS) }
    });

    return crossSource ? { existing: crossSource, matchedBy: 'cross_source' } : null;
}

function touchSource(doc, job, now) {
    const entry = doc.sources.find(item =>
        item.source === job.source && (item.sourceJobId || null) === (job.sourceJobId || null)
    );

    if (entry) {
        entry.lastSeenAt = now;
        return;
    }

    doc.sources.push({
        source: job.source,
        sourceJobId: job.sourceJobId,
        url: job.jobUrl,
        firstSeenAt: now,
        lastSeenAt: now
    });
}

/**
 * Apply a freshly collected job onto an existing record.
 * Returns the list of meaningful fields that changed.
 */
export function mergeIntoExisting(doc, job, now, matchedBy) {
    const changed = [];
    const isPrimary = matchedBy === 'identity' && doc.source === job.source;

    const set = (field, value) => {
        if (!sameValue(doc[field], value)) {
            doc[field] = value;
            changed.push(field);
        }
    };

    if (isPrimary) {
        for (const field of PRIMARY_FIELDS) {
            if (job[field] !== undefined && job[field] !== null) {
                set(field, job[field]);
            }
        }

        if (job.workMode && job.workMode !== 'Unknown') set('workMode', job.workMode);
        if (job.salary && job.salary !== 'Not disclosed') set('salary', job.salary);
        if (!doc.sourceJobId && job.sourceJobId) set('sourceJobId', job.sourceJobId);
    }

    if ((!doc.experience || doc.experience === 'Not specified') && job.experience && job.experience !== 'Not specified') {
        set('experience', job.experience);
    }

    // Description: take it from the primary source, or upgrade a snippet to a full description.
    const newHash = hashText(job.description);
    const oldHash = doc.descriptionHash || hashText(doc.description || '');
    const upgrade = job.descriptionComplete && !doc.descriptionComplete;

    if (job.description && newHash !== oldHash && (isPrimary || upgrade)) {
        doc.description = job.description;
        doc.descriptionComplete = job.descriptionComplete;
        doc.descriptionHash = newHash;
        doc.needsAnalysis = true;
        changed.push('description');
    } else if (!doc.descriptionHash) {
        doc.descriptionHash = oldHash;
    }

    const emails = [...new Set([...(doc.contactEmails || []), ...(job.contactEmails || [])])];
    if (emails.length !== (doc.contactEmails || []).length) {
        doc.contactEmails = emails;
        changed.push('contactEmails');
    }

    if (doc.isActive === false) {
        doc.isActive = true;
        doc.closedAt = undefined;
        doc.closedReason = undefined;
        changed.push('reopened');
    }

    touchSource(doc, job, now);
    doc.lastSeenAt = now;

    return changed;
}

export function buildNewJob(job, now) {
    return new Job({
        ...job,
        canonicalUrl: canonicalizeUrl(job.jobUrl),
        descriptionHash: hashText(job.description),
        needsAnalysis: true,
        recommendation: 'Pending',
        firstSeenAt: now,
        lastSeenAt: now,
        isActive: true,
        sources: [{
            source: job.source,
            sourceJobId: job.sourceJobId,
            url: job.jobUrl,
            firstSeenAt: now,
            lastSeenAt: now
        }]
    });
}

/**
 * Upsert a batch. In dry-run mode nothing is written, but every lookup
 * still runs so the reported counts reflect what --apply would do.
 */
export async function saveJobs(jobs, { now = new Date(), dryRun = true } = {}) {
    const result = { inserted: 0, updated: 0, unchanged: 0, linkedCrossSource: 0, failed: 0, seenIds: [], errors: [] };
    const plannedFingerprints = new Map();

    for (const job of jobs) {
        try {
            const found = await findExisting(job, now);

            if (!found) {
                const fingerprint = buildFingerprint(job);
                const planned = plannedFingerprints.get(fingerprint);

                if (dryRun && planned && planned !== job.source && job.company !== 'Unknown') {
                    result.linkedCrossSource++;
                    continue;
                }

                const doc = buildNewJob(job, now);
                await doc.validate();

                if (!dryRun) {
                    try {
                        await doc.save();
                    } catch (error) {
                        if (error?.code !== 11000) throw error;

                        // Raced with an identical jobUrl: treat as an update.
                        const existing = await Job.findOne({ jobUrl: job.jobUrl });
                        mergeIntoExisting(existing, job, now, 'identity');
                        await existing.save();
                        result.updated++;
                        result.seenIds.push(existing._id);
                        continue;
                    }
                }

                plannedFingerprints.set(fingerprint, job.source);
                result.inserted++;
                result.seenIds.push(doc._id);
                continue;
            }

            const { existing, matchedBy } = found;
            const changed = mergeIntoExisting(existing, job, now, matchedBy);

            if (!dryRun) {
                await existing.save();
            }

            result.seenIds.push(existing._id);

            if (matchedBy === 'cross_source') {
                result.linkedCrossSource++;
            } else if (changed.length) {
                result.updated++;
            } else {
                result.unchanged++;
            }
        } catch (error) {
            result.failed++;
            if (result.errors.length < 10) {
                result.errors.push(`${job.source} ${job.jobUrl}: ${error.message}`);
            }
        }
    }

    return result;
}

/**
 * Close jobs that are no longer open.
 *  - removed_from_source: an authoritative listing (completeScopes) ran
 *    successfully and the job wasn't in it. Skipped if more than half of
 *    a scope would close at once (likely a feed glitch, not real closures).
 *  - deadline_passed: applicationDeadline is in the past.
 *  - stale: collected job not seen by any source for staleDays.
 */
export async function expireJobs({ completeScopes = [], seenIds = [], now = new Date(), staleDays = 30, dryRun = true }) {
    const summary = { removedFromSource: 0, deadlinePassed: 0, stale: 0, skippedScopes: [] };

    const close = async (filter, reason) => {
        if (dryRun) {
            return Job.countDocuments(filter);
        }

        const update = await Job.updateMany(filter, {
            $set: { isActive: false, closedAt: now, closedReason: reason }
        });

        return update.modifiedCount;
    };

    for (const scope of completeScopes) {
        const active = { ...scope, isActive: { $ne: false } };
        const unseen = { ...active, _id: { $nin: seenIds } };

        const [activeCount, unseenCount] = await Promise.all([
            Job.countDocuments(active),
            Job.countDocuments(unseen)
        ]);

        if (activeCount >= 10 && unseenCount / activeCount > 0.5) {
            summary.skippedScopes.push({ scope: String(scope.source), activeCount, unseenCount });
            continue;
        }

        summary.removedFromSource += await close(unseen, 'removed_from_source');
    }

    summary.deadlinePassed = await close(
        { isActive: { $ne: false }, applicationDeadline: { $lt: now } },
        'deadline_passed'
    );

    summary.stale = await close(
        {
            isActive: { $ne: false },
            'sources.0': { $exists: true },
            _id: { $nin: seenIds },
            lastSeenAt: { $lt: new Date(now.getTime() - staleDays * 24 * 60 * 60 * 1000) }
        },
        'stale'
    );

    return summary;
}
