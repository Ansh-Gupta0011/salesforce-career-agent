import { readStored } from '../storage/fileStore.js';
import { env as defaultEnv } from '../../config/env.js';
import { Application, AgentExecution, HRContact, Job, Outreach } from '../../models/index.js';
import { buildRawEmail } from '../../outreach/mime.js';
import { composeApplication, composeFollowUp, profileProblems, validateEmail } from '../../outreach/compose.js';
import { inSendWindow, randomGapMs, zonedParts } from '../../outreach/time.js';
import { loadCandidateContext } from '../analysis/candidateContext.js';
import { createLogger } from '../../utils/logger.js';

/*
 * Agent 7 — Outreach. Sends (auto mode) or drafts (draft mode) application
 * emails to HR from the user's Gmail, attaches the CV, applies the
 * "Apply in Companies" label, and sends one follow-up after N days.
 *
 * Safety rules, all enforced here:
 *  - blocked unless profile (name, phone), CV and Gmail are ready
 *  - auto mode only inside the send window; daily cap (initial + follow-ups)
 *  - bounce kill switch; 60-day per-company cooldown; never twice per job
 *    (unique Outreach record is written BEFORE Gmail is called)
 *  - auto mode only auto-sends to contacts with autoSendEligible;
 *    guessed (pattern) addresses become drafts
 *  - every email passes validateEmail() (no skills/years not on the profile)
 */

const log = createLogger('outreach');
const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_STATUSES = ['queued', 'drafted', 'sent', 'replied', 'bounced'];

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function loadCv(candidate, readFile) {
    const cv = candidate.cv;
    if (!cv?.storagePath) return { problem: 'Upload your CV (PDF) on the Candidate Profile page' };
    try {
        return { attachment: { fileName: cv.fileName || 'CV.pdf', mimeType: 'application/pdf', content: await readFile(cv.storagePath) } };
    } catch {
        return { problem: 'Stored CV file is missing; upload it again' };
    }
}

async function upsertApplication({ job, candidate, status, toEmail, note, nextFollowUpAt, now }) {
    let application = await Application.findOne({ job: job._id });

    if (!application) {
        application = new Application({ job: job._id, candidate: candidate._id, status });
    } else if (['New', 'Shortlisted'].includes(application.status) || status === 'Applied') {
        application.status = status;
    }

    application.channel = 'Email';
    application.recruiter = { ...(application.recruiter?.toObject?.() || {}), email: toEmail };
    if (nextFollowUpAt !== undefined) application.nextFollowUpAt = nextFollowUpAt;
    if (status === 'Applied' && !application.appliedAt) application.appliedAt = now;
    application.$locals.statusSource = 'agent';
    application.$locals.statusNote = note;

    await application.save();
    return application;
}

export async function checkReadiness({ candidate, gmail, dryRun, readFile = readStored, gmailStatus }) {
    const problems = [...profileProblems(candidate)];
    const cv = await loadCv(candidate, readFile);
    if (cv.problem) problems.push(cv.problem);

    if (!dryRun) {
        if (!gmail) problems.push('Connect Gmail (Settings → Connect Gmail)');
        if (gmailStatus?.missingScopes?.length) problems.push('Reconnect Gmail to grant send/label permission');
    }

    return { problems, attachment: cv.attachment };
}

export async function runOutreach({
    dryRun = true,
    now = new Date(),
    env = defaultEnv,
    gmail = null,
    gmailStatus = null,
    resolver,
    sleep = defaultSleep,
    random = Math.random,
    readFile = readStored,
    trigger = 'manual',
    // User picked one job ("Draft email for this job"): ignore the recommendation
    // threshold, always DRAFT (never send), keep every other safety rule.
    onlyJobId = null
} = {}) {
    const context = await loadCandidateContext();
    const { skills } = context;
    // A dry-run preview fills gaps with visible placeholders; real runs are
    // blocked by checkReadiness() until the profile is complete.
    const candidate = dryRun
        ? { ...context.candidate, fullName: context.candidate.fullName || '[Your name]', phone: context.candidate.phone || '[Your phone]' }
        : context.candidate;
    const mode = onlyJobId ? 'draft' : (env.OUTREACH_MODE || 'draft');
    const timeZone = env.TZ || 'Asia/Kolkata';
    const { dayKey } = zonedParts(now, timeZone);

    const summary = {
        mode: dryRun ? 'DRY RUN (nothing sent, nothing written)' : 'APPLIED',
        outreachMode: mode,
        status: 'success',
        problems: [],
        capacity: 0,
        sent: 0,
        drafted: 0,
        followUps: 0,
        failed: 0,
        noContact: 0,
        plan: []
    };

    // ---- readiness / guards (always against the real profile) ----
    const readiness = await checkReadiness({ candidate: context.candidate, gmail, dryRun, readFile, gmailStatus });
    summary.problems.push(...readiness.problems);

    const windowOpen = inSendWindow(now, env.OUTREACH_SEND_WINDOW, timeZone);
    if (!windowOpen) summary.problems.push(`Outside the send window (${env.OUTREACH_SEND_WINDOW} ${timeZone})`);

    // Counted by when the bounce arrived (reply.receivedAt), not when the record was touched.
    const bouncedRecently = await Outreach.countDocuments({ status: 'bounced', 'reply.receivedAt': { $gte: new Date(now - DAY_MS) } });
    if (bouncedRecently >= env.OUTREACH_BOUNCE_KILL_SWITCH) {
        summary.problems.push(`Paused: ${bouncedRecently} bounced emails in the last 24 hours`);
    }

    const usedToday = await Outreach.countDocuments({ dayKey, status: { $in: ACTIVE_STATUSES } });
    let capacity = Math.max(0, env.OUTREACH_DAILY_CAP - usedToday);
    summary.capacity = capacity;
    if (!capacity) summary.problems.push(`Daily limit reached (${env.OUTREACH_DAILY_CAP})`);

    // Window only matters when emails actually go out.
    const blocking = summary.problems.filter(problem => !(problem.startsWith('Outside the send window') && (mode === 'draft' || dryRun)));
    if (!dryRun && blocking.length) {
        summary.status = 'blocked';
        return summary;
    }

    const execution = dryRun ? null : await AgentExecution.create({ agent: 'outreach', trigger, params: { mode } });
    const fromEmail = gmail && !dryRun ? await gmail.getProfileEmail() : candidate.email || 'your-gmail@gmail.com';
    const labelId = gmail && !dryRun ? await gmail.ensureLabel(env.GMAIL_LABEL_NAME) : null;
    const from = { name: candidate.fullName || 'Candidate', email: fromEmail };
    const canAutoSend = mode === 'auto' && windowOpen;
    let lastWasSend = false;

    async function deliver({ outreach, raw, action, threadId }) {
        if (lastWasSend && action === 'send') await sleep(randomGapMs(env.OUTREACH_GAP_MINUTES, random));

        const result = action === 'send'
            ? await gmail.sendMessage(raw, threadId)
            : await gmail.createDraft(raw, threadId);

        try {
            await gmail.addLabels(result.messageId, [labelId]);
        } catch (error) {
            log.warn(`Could not label message ${result.messageId}: ${error.message}`);
        }

        let rfcMessageId;
        try {
            rfcMessageId = (await gmail.getMessageMeta(result.messageId)).rfcMessageId;
        } catch {
            rfcMessageId = undefined;
        }

        outreach.status = action === 'send' ? 'sent' : 'drafted';
        outreach.gmail = { messageId: result.messageId, threadId: result.threadId, draftId: result.draftId, labelId, rfcMessageId };
        if (action === 'send') outreach.sentAt = now;
        await outreach.save();

        lastWasSend = action === 'send';
        return result;
    }

    async function reserve(fields) {
        try {
            return await Outreach.create({ ...fields, status: 'queued', dayKey });
        } catch (error) {
            if (error?.code === 11000) return null; // already emailed for this job/type
            throw error;
        }
    }

    function stopOnAuthError(error) {
        return [401, 403].includes(error?.code) || [401, 403].includes(error?.response?.status) || /invalid_grant|insufficient/i.test(error?.message || '');
    }

    let stop = false;
    const plannedCompanies = new Set();

    // ---- follow-ups first (oldest applications) ----
    const due = onlyJobId ? [] : await Outreach.find({
        type: 'initial',
        status: 'sent',
        sentAt: { $lte: new Date(now - env.OUTREACH_FOLLOW_UP_DAYS * DAY_MS) }
    }).populate('job').sort({ sentAt: 1 });

    for (const original of due) {
        if (stop || capacity <= 0) break;
        if (!original.job || original.job.isActive === false) continue;
        if (await Outreach.exists({ job: original.job._id, toEmail: original.toEmail, type: 'follow_up' })) continue;

        const contactForFollowUp = original.hrContact ? await HRContact.findById(original.hrContact).select('name').lean() : null;
        const email = composeFollowUp({ original, candidate, job: original.job, recruiterName: contactForFollowUp?.name });
        const action = canAutoSend ? 'send' : 'draft';
        summary.plan.push({ kind: 'follow_up', title: original.job.title, company: original.companyName, to: original.toEmail, action });
        capacity--;

        if (dryRun) continue;

        const outreach = await reserve({
            job: original.job._id, application: original.application, hrContact: original.hrContact,
            companyName: original.companyName, toEmail: original.toEmail, type: 'follow_up',
            mode: action === 'send' ? 'auto' : 'draft', subject: email.subject, bodyText: email.text,
            contactSource: original.contactSource, validation: { passed: true, checkedAt: now }
        });
        if (!outreach) continue;

        try {
            const raw = buildRawEmail({
                from, to: { email: original.toEmail }, subject: email.subject, text: email.text,
                inReplyTo: original.gmail?.rfcMessageId, references: original.gmail?.rfcMessageId
            });
            await deliver({ outreach, raw, action, threadId: original.gmail?.threadId });
            summary.followUps++;
            await Application.updateOne({ job: original.job._id }, { $inc: { followUpCount: 1 }, $unset: { nextFollowUpAt: 1 } });
        } catch (error) {
            outreach.status = 'failed';
            outreach.error = error.message.slice(0, 500);
            await outreach.save();
            summary.failed++;
            execution?.recordError(error, { outreachId: String(outreach._id) });
            if (stopOnAuthError(error)) stop = true;
        }
    }

    // ---- new applications ----
    const recommendations = env.OUTREACH_RECOMMENDATIONS.split(',').map(value => value.trim());
    const jobs = onlyJobId ? await Job.find({ _id: onlyJobId, isActive: { $ne: false } }) : await Job.find({
        isActive: { $ne: false },
        dismissedAt: null,
        recommendation: { $in: recommendations },
        matchScore: { $gte: env.OUTREACH_MIN_SCORE }
    }).sort({ matchScore: -1, postedAt: -1 }).limit(200);

    for (const job of jobs) {
        if (stop) break;
        if (capacity <= 0) {
            summary.plan.push({ kind: 'initial', title: job.title, company: job.company, action: 'skip', reason: 'Daily limit reached' });
            break;
        }

        const entry = { kind: 'initial', jobId: String(job._id), title: job.title, company: job.company, score: job.matchScore };

        if (job.analysis?.redFlags?.length) {
            summary.plan.push({ ...entry, action: 'skip', reason: `Red flags: ${job.analysis.redFlags.join('; ')}` });
            continue;
        }
        if (await Outreach.exists({ job: job._id, type: 'initial', status: { $ne: 'cancelled' } })) continue;
        // The user deleted/cancelled the email for this job before: never write it again (the unique index would refuse it anyway).
        if (!onlyJobId && await Outreach.exists({ job: job._id, type: 'initial', status: 'cancelled' })) {
            summary.plan.push({ ...entry, action: 'skip', reason: 'You cancelled the email for this job earlier' });
            continue;
        }

        const application = await Application.findOne({ job: job._id });
        if (application && !['New', 'Shortlisted'].includes(application.status)) continue;

        const cooldownSince = new Date(now - env.OUTREACH_COMPANY_COOLDOWN_DAYS * DAY_MS);
        // plannedCompanies covers dry runs (nothing is written, so the DB check can't see this run's plan).
        // "Unknown company" (e.g. a post that didn't name it) can't be compared, so it never blocks another job.
        const knownCompany = !/^unknown/i.test(job.company || '');
        if (knownCompany && (plannedCompanies.has(job.company.toLowerCase())
            || await Outreach.exists({ companyName: job.company, status: { $in: ACTIVE_STATUSES }, createdAt: { $gte: cooldownSince } }))) {
            summary.plan.push({ ...entry, action: 'skip', reason: `Already contacted ${job.company} in the last ${env.OUTREACH_COMPANY_COOLDOWN_DAYS} days` });
            continue;
        }

        const resolution = await resolver.resolve(job, { dryRun });

        if (!dryRun && !resolution.cached) {
            job.contactResolution = {
                status: resolution.contact ? 'found' : 'none',
                email: resolution.contact?.email,
                tier: resolution.tier || undefined,
                tried: resolution.tried,
                checkedAt: now
            };
            await job.save();
        }

        const contact = resolution.contact;
        if (!contact) {
            summary.noContact++;
            summary.plan.push({ ...entry, action: 'ready_to_apply', reason: resolution.reason || 'No HR email found' });
            continue;
        }

        let action = 'draft';
        let reason;
        if (canAutoSend && contact.autoSendEligible) {
            action = 'send';
        } else if (mode === 'auto' && !contact.autoSendEligible) {
            reason = `${contact.source} address: draft only`;
        }

        const matchedSkills = [...new Set([...(job.analysis?.matchedMandatorySkills || []), ...(job.analysis?.matchedPreferredSkills || [])])];
        const email = composeApplication({
            job, candidate, matchedSkills, recruiterName: contact.name,
            profileSkills: skills.map(skill => skill.name)
        });
        const validation = validateEmail(email, { candidate, skills, job });

        if (!validation.passed) {
            summary.plan.push({ ...entry, to: contact.email, action: 'skip', reason: `Email failed checks: ${validation.problems.join('; ')}` });
            continue;
        }

        summary.plan.push({ ...entry, to: contact.email, contactSource: contact.source, action, reason, subject: email.subject });
        plannedCompanies.add(job.company.toLowerCase());
        capacity--;

        if (dryRun) continue;

        const outreach = await reserve({
            job: job._id, application: application?._id, hrContact: contact._id, companyName: job.company,
            toEmail: contact.email, type: 'initial', mode: action === 'send' ? 'auto' : 'draft',
            subject: email.subject, bodyText: email.text, contactSource: contact.source,
            attachments: [{ fileName: readiness.attachment.fileName, sha256: candidate.cv?.sha256 }],
            validation: { passed: true, unsupportedClaims: [], checkedAt: now }
        });
        if (!outreach) continue;

        try {
            const raw = buildRawEmail({
                from, to: { email: contact.email }, subject: email.subject, text: email.text,
                attachment: readiness.attachment
            });
            await deliver({ outreach, raw, action });

            const app = await upsertApplication({
                job, candidate, toEmail: contact.email, now,
                status: action === 'send' ? 'Applied' : 'Shortlisted',
                note: action === 'send' ? `Emailed ${contact.email}` : `Draft ready in Gmail for ${contact.email}`,
                nextFollowUpAt: action === 'send' ? new Date(now.getTime() + env.OUTREACH_FOLLOW_UP_DAYS * DAY_MS) : undefined
            });
            outreach.application = app._id;
            await outreach.save();

            if (action === 'send') {
                summary.sent++;
                await HRContact.updateOne({ _id: contact._id }, { $set: { lastContactedAt: now } });
            } else {
                summary.drafted++;
            }
        } catch (error) {
            outreach.status = 'failed';
            outreach.error = error.message.slice(0, 500);
            await outreach.save();
            summary.failed++;
            execution?.recordError(error, { jobId: String(job._id) });
            if (stopOnAuthError(error)) stop = true;
        }
    }

    if (summary.failed) summary.status = summary.sent + summary.drafted + summary.followUps ? 'partial' : 'failed';
    if (stop) summary.problems.push('Stopped: Gmail rejected the request (reconnect Gmail)');

    if (execution) {
        await execution.finish(summary.status, {
            sent: summary.sent, drafted: summary.drafted, followUps: summary.followUps,
            failed: summary.failed, noContact: summary.noContact, mode
        });
    }

    log.info(`Outreach ${summary.mode}: sent ${summary.sent}, drafted ${summary.drafted}, follow-ups ${summary.followUps}`);
    return summary;
}
