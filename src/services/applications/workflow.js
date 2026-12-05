import { Application, Outreach } from '../../models/index.js';

/*
 * Application workflow rules (Agent 5).
 *
 * Any status can be set by the user (corrections must always be possible);
 * these rules only keep dates consistent:
 *  - Applied            -> appliedAt set; follow-up reminder in N days if none
 *  - Interview added    -> status becomes "Interview Scheduled" while the
 *                          application is still open
 *  - Selected/Rejected  -> follow-up reminder cleared (closed)
 */

const DAY = 24 * 60 * 60 * 1000;
export const OPEN_STATUSES = ['New', 'Shortlisted', 'Applied', 'Interview Scheduled', 'On Hold'];
export const CLOSED_STATUSES = ['Selected', 'Rejected'];

export function applyStatus(application, status, { source = 'user', note, now = new Date(), followUpDays = 7 } = {}) {
    if (status && status !== application.status) {
        application.status = status;
        application.$locals.statusSource = source;
        application.$locals.statusNote = note;
    }

    if (application.status === 'Applied') {
        if (!application.appliedAt) application.appliedAt = now;
        if (!application.nextFollowUpAt) application.nextFollowUpAt = new Date(now.getTime() + followUpDays * DAY);
    }

    if (CLOSED_STATUSES.includes(application.status)) {
        application.nextFollowUpAt = undefined;
    }

    return application;
}

export function addInterview(application, interview, { now = new Date() } = {}) {
    application.interviews.push(interview);

    if (['New', 'Shortlisted', 'Applied', 'On Hold'].includes(application.status)) {
        applyStatus(application, 'Interview Scheduled', { note: `Interview added: ${interview.round || 'round'}`, now });
    }

    return application;
}

/**
 * Reminders for the tracker and dashboard.
 *  followUps   open applications whose follow-up date is today or overdue
 *  interviews  interviews in the next 7 days (pending outcome)
 *  stale       applied 14+ days ago, no update since, no follow-up planned
 */
export async function getReminders(now = new Date()) {
    const endOfToday = new Date(now.getTime() + DAY);
    const weekAhead = new Date(now.getTime() + 7 * DAY);
    const staleBefore = new Date(now.getTime() - 14 * DAY);

    const populate = { path: 'job', select: 'title company jobUrl' };

    const [followUps, withInterviews, stale] = await Promise.all([
        Application.find({ status: { $in: OPEN_STATUSES }, nextFollowUpAt: { $lte: endOfToday } })
            .populate(populate).sort({ nextFollowUpAt: 1 }).limit(50).lean(),
        Application.find({ 'interviews.scheduledAt': { $gte: new Date(now.getTime() - 2 * 60 * 60 * 1000), $lte: weekAhead } })
            .populate(populate).lean(),
        Application.find({
            status: 'Applied',
            appliedAt: { $lte: staleBefore },
            updatedAt: { $lte: staleBefore },
            $or: [{ nextFollowUpAt: null }, { nextFollowUpAt: { $exists: false } }]
        }).populate(populate).sort({ appliedAt: 1 }).limit(50).lean()
    ]);

    const interviews = withInterviews
        .flatMap(application => application.interviews
            .filter(item => item.outcome === 'Pending' && item.scheduledAt >= new Date(now.getTime() - 2 * 60 * 60 * 1000) && item.scheduledAt <= weekAhead)
            .map(item => ({ applicationId: application._id, job: application.job, ...item })))
        .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));

    const shape = application => ({
        applicationId: application._id,
        job: application.job,
        status: application.status,
        appliedAt: application.appliedAt,
        nextFollowUpAt: application.nextFollowUpAt,
        recruiterEmail: application.recruiter?.email
    });

    return {
        followUps: followUps.map(shape),
        interviews,
        stale: stale.map(shape),
        total: followUps.length + interviews.length + stale.length
    };
}

/** Full application with its job and the HR emails sent for it. */
export async function getApplicationDetail(id) {
    const application = await Application.findById(id)
        .populate('job', 'title company location jobUrl recommendation matchScore source isActive')
        .lean();

    if (!application) return null;

    const emails = await Outreach.find({ job: application.job?._id })
        .select('type status toEmail subject sentAt createdAt reply contactSource mode')
        .sort({ createdAt: 1 })
        .lean();

    return { application, emails };
}
