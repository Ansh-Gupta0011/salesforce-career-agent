import { readStored } from '../services/storage/fileStore.js';
import express from 'express';
import { Application, Job } from '../models/index.js';
import { canonicalizeUrl } from '../models/Job.js';
import { matchJobLink } from '../collectors/gmailAlertParser.js';
import { composeApplication, validateEmail } from '../outreach/compose.js';
import { loadCandidateContext } from '../services/analysis/candidateContext.js';
import { connectionStatus } from '../integrations/gmail/auth.js';
import { getGmailClient } from '../integrations/gmail/gmailClient.js';
import { requireExtensionToken } from '../middleware/localOnly.js';

/*
 * Endpoints used by the Chrome extension (all require the pairing key).
 *   GET /api/extension/profile       values for autofill (profile facts only)
 *   GET /api/extension/match?url=    the job in your list for this page, if any
 *   GET /api/extension/cv            the stored CV as base64 (for "Attach CV")
 */

const router = express.Router();
router.use(requireExtensionToken);

const fail = (status, message) => Object.assign(new Error(message), { status });

async function profilePayload(job = null) {
    const { candidate, skills } = await loadCandidateContext();
    const [firstName, ...rest] = String(candidate.fullName || '').trim().split(/\s+/);

    let email = candidate.email;
    if (!email) {
        const status = await connectionStatus().catch(() => ({ connected: false }));
        if (status.connected) email = await (await getGmailClient())?.getProfileEmail().catch(() => null);
    }

    const city = (candidate.preferredLocations || []).find(location => !/remote/i.test(location)) || null;

    let coverNote = null;
    if (job && candidate.fullName && candidate.phone) {
        const matchedSkills = [...new Set([...(job.analysis?.matchedMandatorySkills || []), ...(job.analysis?.matchedPreferredSkills || [])])];
        const draft = composeApplication({ job, candidate, matchedSkills, profileSkills: skills.map(skill => skill.name) });
        // A form's cover-note box: drop the greeting line and the signature block.
        const body = draft.text.split('\n\n').slice(1, -1).join('\n\n');
        if (validateEmail(draft, { candidate, skills, job }).passed) coverNote = body;
    }

    return {
        fullName: candidate.fullName || null,
        firstName: firstName || null,
        lastName: rest.join(' ') || null,
        email: email || null,
        phone: candidate.phone || null,
        city,
        currentRole: candidate.currentRole || candidate.headline || null,
        qualification: candidate.qualification || null,
        totalExperienceYears: candidate.totalExperienceYears ?? null,
        salesforceExperienceYears: candidate.salesforceExperienceYears ?? null,
        expectedCtc: candidate.expectedCtc?.maxLpa ? { minLpa: candidate.expectedCtc.minLpa, maxLpa: candidate.expectedCtc.maxLpa } : null,
        noticePeriodDays: candidate.noticePeriodDays ?? null,
        skills: skills.map(skill => skill.name),
        coverNote,
        hasCv: Boolean(candidate.cv?.storagePath)
    };
}

export async function findJobForUrl(rawUrl) {
    let url;
    try {
        url = new URL(rawUrl);
    } catch {
        return null;
    }

    const ids = new Set();
    const link = matchJobLink(url.href);
    if (link) ids.add(link.id);

    // LinkedIn search/collection pages show the job in a side panel: ?currentJobId=123
    const currentJobId = url.searchParams.get('currentJobId');
    if (/linkedin\./.test(url.hostname) && /^\d{6,}$/.test(currentJobId || '')) ids.add(currentJobId);

    const or = [{ canonicalUrl: canonicalizeUrl(url.href) }, { jobUrl: url.href }];
    for (const id of ids) {
        or.push({ sourceJobId: id }, { 'sources.sourceJobId': id });
    }

    return Job.findOne({ $or: or });
}

router.get('/profile', async (req, res, next) => {
    try {
        const job = req.query.url ? await findJobForUrl(String(req.query.url)) : null;
        res.json({ success: true, profile: await profilePayload(job) });
    } catch (error) {
        next(error);
    }
});

router.get('/match', async (req, res, next) => {
    try {
        const job = await findJobForUrl(String(req.query.url || ''));
        if (!job) return res.json({ success: true, job: null });

        const application = await Application.findOne({ job: job._id }).lean();
        res.json({
            success: true,
            job: {
                _id: job._id,
                title: job.title,
                company: job.company,
                recommendation: job.recommendation,
                matchScore: job.matchScore,
                missingMandatorySkills: job.analysis?.missingMandatorySkills || []
            },
            application: application ? { status: application.status, appliedAt: application.appliedAt } : null
        });
    } catch (error) {
        next(error);
    }
});

router.get('/cv', async (req, res, next) => {
    try {
        const { candidate } = await loadCandidateContext();
        const cv = candidate.cv;
        if (!cv?.storagePath) throw fail(404, 'No CV uploaded');
        const content = await readStored(cv.storagePath);
        res.json({ success: true, fileName: cv.fileName || 'CV.pdf', mimeType: 'application/pdf', base64: content.toString('base64') });
    } catch (error) {
        next(error.code === 'ENOENT' ? fail(404, 'Stored CV file is missing; upload it again') : error);
    }
});

export default router;
