import { execFile } from 'node:child_process';
import { Job, Outreach } from '../../models/index.js';
import { buildRawEmail } from '../../outreach/mime.js';
import { createLogger } from '../../utils/logger.js';

/*
 * Tells the user about new matches right away (hourly watch):
 *   - a Mac notification (macOS Notification Centre)
 *   - an email to their OWN Gmail address (pushes to the phone), listing each
 *     job, the HR email drafted for it and a link to send it from Gmail Drafts.
 * Nothing is sent to anyone else; every job/draft is reported only once.
 */

const log = createLogger('notify');
const FRESH_MS = 3 * 24 * 60 * 60 * 1000; // never announce old backlog
const DASHBOARD = 'http://localhost:5050';

export async function collectNews({ now = new Date(), recommendations = ['Strong Match', 'Possible Match'] } = {}) {
    const since = new Date(now - FRESH_MS);
    const drafts = await Outreach.find({ type: 'initial', status: 'drafted', notifiedAt: null, createdAt: { $gte: since } })
        .populate('job', 'title company matchScore recommendation jobUrl location')
        .sort({ createdAt: 1 }).lean();
    const draftedJobIds = new Set(drafts.map(draft => String(draft.job?._id)));
    const anyEmail = await Outreach.distinct('job', { type: 'initial' });
    const skip = new Set([...draftedJobIds, ...anyEmail.map(String)]);

    const matches = (await Job.find({
        isActive: true, notifiedAt: null, recommendation: { $in: recommendations }, firstSeenAt: { $gte: since }
    }).select('title company matchScore recommendation jobUrl location').sort({ matchScore: -1 }).lean())
        .filter(job => !skip.has(String(job._id)));

    return { drafts: drafts.filter(draft => draft.job), matches };
}

const draftLink = draft => draft.gmail?.messageId
    ? `https://mail.google.com/mail/u/0/#drafts?compose=${draft.gmail.messageId}`
    : 'https://mail.google.com/mail/u/0/#drafts';

export function composeNotice({ drafts, matches }) {
    const jobs = drafts.length + matches.length;
    const subject = drafts.length
        ? `${drafts.length} HR email${drafts.length > 1 ? 's' : ''} ready to send — new Salesforce job${jobs > 1 ? 's' : ''}`
        : `${matches.length} new Salesforce job match${matches.length > 1 ? 'es' : ''}`;

    const lines = [];
    if (drafts.length) {
        lines.push('READY TO SEND (open the draft, check it, press Send):', '');
        for (const draft of drafts) {
            const job = draft.job;
            lines.push(`• ${job.title} — ${job.company} (${job.recommendation}, ${job.matchScore}%)`,
                `  To: ${draft.toEmail}`, `  Send: ${draftLink(draft)}`, `  Job: ${job.jobUrl}`, '');
        }
    }
    if (matches.length) {
        lines.push('NEW MATCHES WITHOUT AN HR EMAIL (apply on the site, or add an HR email in the dashboard):', '');
        for (const job of matches) {
            lines.push(`• ${job.title} — ${job.company} (${job.recommendation}, ${job.matchScore}%)`, `  Apply: ${job.jobUrl}`, '');
        }
    }
    lines.push(`Dashboard: ${DASHBOARD}/outreach`, '', '— Your Career Agent (hourly job watch)');

    const desktop = drafts.length
        ? `${drafts.length} email${drafts.length > 1 ? 's' : ''} to HR ready in Gmail Drafts: ${drafts.map(draft => draft.job.company).slice(0, 3).join(', ')}`
        : `${matches.length} new match${matches.length > 1 ? 'es' : ''}: ${matches.map(job => job.company).slice(0, 3).join(', ')}`;

    return { subject, text: lines.join('\n'), desktop };
}

export function macNotification(title, message, run = execFile) {
    if (process.platform !== 'darwin') return Promise.resolve(false);
    const quote = value => `"${String(value).replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ').slice(0, 240)}"`;
    const script = `display notification ${quote(message)} with title ${quote(title)} sound name "Glass"`;
    return new Promise(resolve => run('osascript', ['-e', script], { timeout: 10000 }, error => resolve(!error)));
}

/**
 * @returns {{ drafts, matches, desktop: boolean, email: boolean }}
 */
export async function notifyNews({ gmail, watch, recommendations, now = new Date(), desktop = macNotification } = {}) {
    const news = await collectNews({ now, recommendations });
    const result = { drafts: news.drafts.length, matches: news.matches.length, desktop: false, email: false };
    if (!news.drafts.length && !news.matches.length) return result;

    const notice = composeNotice(news);
    if (watch.notifyDesktop) result.desktop = await desktop('Career Agent', notice.desktop).catch(() => false);
    if (watch.notifyEmail && gmail) {
        try {
            const me = await gmail.getProfileEmail();
            await gmail.sendMessage(buildRawEmail({ from: { name: 'Career Agent', email: me }, to: { email: me }, subject: notice.subject, text: notice.text }));
            result.email = true;
        } catch (error) {
            log.warn(`Could not email the notification: ${error.message}`);
        }
    }

    // Mark as told only if at least one channel worked, so nothing is lost silently.
    if (result.desktop || result.email || (!watch.notifyDesktop && !watch.notifyEmail)) {
        await Outreach.updateMany({ _id: { $in: news.drafts.map(draft => draft._id) } }, { $set: { notifiedAt: now } });
        await Job.updateMany({ _id: { $in: news.matches.map(job => job._id) } }, { $set: { notifiedAt: now } });
    }
    log.info(`Notified: ${result.drafts} draft(s), ${result.matches} match(es) [desktop ${result.desktop}, email ${result.email}]`);
    return result;
}
