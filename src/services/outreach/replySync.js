import { Application, AgentExecution, HRContact, Outreach } from '../../models/index.js';
import { createLogger } from '../../utils/logger.js';

/*
 * Agent 5 (Gmail part) — keeps outreach + applications in sync with Gmail:
 *  - drafts the user sent from Gmail -> outreach "sent", application "Applied"
 *  - drafts the user deleted          -> outreach "cancelled"
 *  - replies in the thread            -> classified; application updated
 *  - bounces                          -> contact blocked, kill-switch counter
 * Classification is deterministic (keywords + headers); the user can correct
 * any application status in the tracker.
 */

const log = createLogger('reply-sync');

const BOUNCE_FROM = /mailer-daemon|postmaster/i;
const BOUNCE_SUBJECT = /delivery status notification|undeliverable|delivery (has )?failed|failure notice|returned mail|mail delivery failed/i;
const AUTO_SUBJECT = /automatic reply|auto[- ]?reply|out of (the )?office|autoreply|thank you for (your )?(email|application)\b.*received/i;
const INTERVIEW = /\binterview|\bschedul|\bavailability|\bavailable for a (call|discussion)|\bshortlisted|\bnext round|\btechnical round|\bcall with/i;
const REJECTION = /\bregret|\bunfortunately|not (be )?(moving|proceed|progress)|other candidates|not been selected|not selected|position has been filled|no longer (open|available)/i;
const MORE_INFO = /\?|could you|please (share|send|provide|confirm)|kindly (share|send|provide)|current ctc|expected ctc|notice period/i;

export function classifyMessage({ from = '', subject = '', snippet = '', autoSubmitted = null }) {
    if (BOUNCE_FROM.test(from) || BOUNCE_SUBJECT.test(subject)) return 'bounce';
    if ((autoSubmitted && autoSubmitted.toLowerCase() !== 'no') || AUTO_SUBJECT.test(subject)) return 'auto_reply';

    const text = `${subject}\n${snippet}`;
    if (REJECTION.test(text)) return 'rejection';
    if (INTERVIEW.test(text)) return 'interview';
    if (MORE_INFO.test(text)) return 'more_info';
    return 'other';
}

async function setApplicationStatus(outreach, status, note) {
    const application = outreach.application
        ? await Application.findById(outreach.application)
        : await Application.findOne({ job: outreach.job });
    if (!application) return;

    if (status && application.status !== status) application.status = status;
    application.$locals.statusSource = 'agent';
    application.$locals.statusNote = note;
    if (status === 'Applied' && !application.appliedAt) application.appliedAt = new Date();
    if (status !== 'Applied') application.nextFollowUpAt = undefined;
    application.notes = [application.notes, note].filter(Boolean).join('\n').slice(-5000);
    await application.save();
}

export async function runReplySync({ gmail, dryRun = true, now = new Date(), trigger = 'manual', followUpDays = 7 } = {}) {
    const summary = { mode: dryRun ? 'DRY RUN' : 'APPLIED', checked: 0, draftsSent: 0, draftsCancelled: 0, replies: 0, bounces: 0, autoReplies: 0, byClassification: {}, errors: [] };

    if (!gmail) {
        summary.errors.push('Gmail not connected');
        return summary;
    }

    const execution = dryRun ? null : await AgentExecution.create({ agent: 'reply_sync', trigger });
    const myEmail = (await gmail.getProfileEmail()).toLowerCase();

    // 1. Drafts: sent or deleted by the user in Gmail?
    for (const outreach of await Outreach.find({ status: 'drafted' })) {
        summary.checked++;
        try {
            if (outreach.gmail?.draftId && await gmail.draftExists(outreach.gmail.draftId)) continue;

            let meta = null;
            try {
                meta = await gmail.getMessageMeta(outreach.gmail.messageId);
            } catch {
                meta = null;
            }

            if (meta?.labelIds?.includes('SENT')) {
                summary.draftsSent++;
                if (dryRun) continue;
                outreach.status = 'sent';
                outreach.sentAt = outreach.sentAt || now;
                outreach.gmail.rfcMessageId = outreach.gmail.rfcMessageId || meta.rfcMessageId;
                outreach.gmail.threadId = meta.threadId || outreach.gmail.threadId;
                await outreach.save();
                if (outreach.type === 'initial') {
                    await setApplicationStatus(outreach, 'Applied', `Sent from Gmail to ${outreach.toEmail}`);
                    await Application.updateOne(
                        { job: outreach.job },
                        { $set: { nextFollowUpAt: new Date(now.getTime() + followUpDays * 86400000) } }
                    );
                }
            } else {
                summary.draftsCancelled++;
                if (dryRun) continue;
                outreach.status = 'cancelled';
                await outreach.save();
            }
        } catch (error) {
            summary.errors.push(`${outreach.toEmail}: ${error.message}`);
        }
    }

    // 2. Sent emails: any reply or bounce in the thread?
    for (const outreach of await Outreach.find({ status: 'sent', 'gmail.threadId': { $exists: true } })) {
        summary.checked++;
        try {
            const messages = await gmail.getThreadMessages(outreach.gmail.threadId);
            const incoming = messages
                .filter(message => message.internalDate > (outreach.sentAt || outreach.createdAt))
                .filter(message => !message.labelIds.includes('SENT') && !message.labelIds.includes('DRAFT'))
                .filter(message => !message.from.toLowerCase().includes(myEmail))
                // Oldest first, so an early auto-reply is recorded before the real answer.
                .sort((a, b) => a.internalDate - b.internalDate);

            for (const message of incoming) {
                const classification = classifyMessage(message);
                summary.byClassification[classification] = (summary.byClassification[classification] || 0) + 1;

                if (classification === 'auto_reply') {
                    summary.autoReplies++;
                    continue;
                }

                if (dryRun) {
                    if (classification === 'bounce') summary.bounces++; else summary.replies++;
                    break;
                }

                if (outreach.gmail.labelId) {
                    await gmail.addLabels(message.id, [outreach.gmail.labelId]).catch(() => {});
                }

                if (classification === 'bounce') {
                    summary.bounces++;
                    outreach.status = 'bounced';
                    outreach.reply = { receivedAt: message.internalDate, classification: 'other', snippet: message.snippet.slice(0, 500) };
                    await outreach.save();
                    await HRContact.updateOne({ _id: outreach.hrContact }, { $inc: { bounceCount: 1 }, $set: { doNotContact: true } });
                    await setApplicationStatus(outreach, null, `Email to ${outreach.toEmail} bounced; contact blocked`);
                    break;
                }

                summary.replies++;
                outreach.status = 'replied';
                outreach.reply = { receivedAt: message.internalDate, classification, snippet: message.snippet.slice(0, 500) };
                await outreach.save();

                const status = classification === 'interview' ? 'Interview Scheduled'
                    : classification === 'rejection' ? 'Rejected'
                        : null;
                await setApplicationStatus(outreach, status, `HR replied (${classification}, detected automatically — please confirm): "${message.snippet.slice(0, 160)}"`);
                break;
            }
        } catch (error) {
            summary.errors.push(`${outreach.toEmail}: ${error.message}`);
            execution?.recordError(error, { outreachId: String(outreach._id) });
        }
    }

    if (execution) {
        await execution.finish(summary.errors.length ? 'partial' : 'success', summary);
    }

    log.info(`Reply sync ${summary.mode}: ${summary.replies} replies, ${summary.bounces} bounces, ${summary.draftsSent} drafts sent`);
    return summary;
}
