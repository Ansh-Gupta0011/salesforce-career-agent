import { env } from '../config/env.js';
import { DB_PREFIX, readStored, saveToDb } from '../services/storage/fileStore.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Candidate, Skill, SKILL_CATEGORIES, SKILL_PROFICIENCY, WORK_MODES } from '../models/index.js';

/*
 * Candidate profile management.
 *   GET    /api/candidate                 profile + skills
 *   PUT    /api/candidate                 update profile fields
 *   POST   /api/candidate/skills          add a skill
 *   PATCH  /api/candidate/skills/:id      edit a skill
 *   DELETE /api/candidate/skills/:id      remove a skill
 *   POST   /api/candidate/cv              upload CV (raw application/pdf body, <= 5 MB)
 *   GET    /api/candidate/cv              download the stored CV
 *
 * Any change that affects matching bumps profileVersion, which makes the
 * analyzer re-score jobs (without new LLM calls — job facts are cached).
 */

const router = express.Router();

// Overridable so tests never write into the real uploads folder.
export const CV_DIR = path.resolve(process.env.CV_UPLOAD_DIR || path.join(process.cwd(), 'uploads', 'cv'));
const MAX_CV_BYTES = 5 * 1024 * 1024;

const fail = (status, message) => Object.assign(new Error(message), { status });

const ProfileSchema = z.object({
    fullName: z.string().trim().max(120).optional(),
    email: z.union([z.string().trim().email(), z.literal('')]).optional(),
    phone: z.string().trim().max(20).optional(),
    headline: z.string().trim().max(160).optional(),
    currentRole: z.string().trim().max(120).optional(),
    totalExperienceYears: z.number().min(0).max(50).optional(),
    salesforceExperienceYears: z.number().min(0).max(50).optional(),
    qualification: z.string().trim().max(120).optional(),
    expectedCtc: z.object({ minLpa: z.number().min(0).max(500), maxLpa: z.number().min(0).max(500) })
        .refine(value => value.maxLpa >= value.minLpa, 'maxLpa must be >= minLpa')
        .optional(),
    noticePeriodDays: z.number().int().min(0).max(180).optional(),
    preferredLocations: z.array(z.string().trim().min(1).max(60)).max(15).optional(),
    preferredWorkModes: z.array(z.enum(WORK_MODES)).max(4).optional()
}).strict();

const SkillSchema = z.object({
    name: z.string().trim().min(1).max(80),
    category: z.enum(SKILL_CATEGORIES).optional(),
    proficiency: z.enum(SKILL_PROFICIENCY).optional(),
    yearsUsed: z.number().min(0).max(50).optional(),
    aliases: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
    evidence: z.string().trim().max(500).optional()
}).strict();

function parse(schema, body) {
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success) {
        throw fail(400, parsed.error.issues.map(issue => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; '));
    }
    return parsed.data;
}

async function activeCandidate() {
    const candidate = await Candidate.findOne({ isActive: true });
    if (!candidate) throw fail(404, 'No candidate profile. Run: npm run seed');
    return candidate;
}

const bumpVersion = candidateId => Candidate.updateOne({ _id: candidateId }, { $inc: { profileVersion: 1 } });

function publicCandidate(candidate) {
    const data = candidate.toObject ? candidate.toObject() : candidate;
    if (data.cv) {
        delete data.cv.extractedText;
        delete data.cv.storagePath;
    }
    return data;
}

router.get('/', async (req, res, next) => {
    try {
        const candidate = await activeCandidate();
        const skills = await Skill.find({ candidate: candidate._id }).sort({ category: 1, name: 1 }).lean();
        res.json({ success: true, candidate: publicCandidate(candidate), skills });
    } catch (error) {
        next(error);
    }
});

router.put('/', async (req, res, next) => {
    try {
        const updates = parse(ProfileSchema, req.body);
        const candidate = await activeCandidate();

        for (const [key, value] of Object.entries(updates)) {
            candidate.set(key, value === '' ? undefined : value);
        }

        await candidate.save(); // pre-save hook bumps profileVersion for matching fields
        res.json({ success: true, candidate: publicCandidate(candidate) });
    } catch (error) {
        next(error);
    }
});

router.post('/skills', async (req, res, next) => {
    try {
        const data = parse(SkillSchema, req.body);
        const candidate = await activeCandidate();
        const skill = await Skill.create({ ...data, candidate: candidate._id, source: 'manual' });
        await bumpVersion(candidate._id);
        res.status(201).json({ success: true, skill });
    } catch (error) {
        next(error);
    }
});

router.patch('/skills/:id', async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) throw fail(400, 'Invalid skill id');
        const data = parse(SkillSchema.partial(), req.body);
        const candidate = await activeCandidate();

        const skill = await Skill.findOne({ _id: req.params.id, candidate: candidate._id });
        if (!skill) throw fail(404, 'Skill not found');

        skill.set(data);
        await skill.save();
        await bumpVersion(candidate._id);
        res.json({ success: true, skill });
    } catch (error) {
        next(error);
    }
});

router.delete('/skills/:id', async (req, res, next) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) throw fail(400, 'Invalid skill id');
        const candidate = await activeCandidate();
        const result = await Skill.deleteOne({ _id: req.params.id, candidate: candidate._id });
        if (!result.deletedCount) throw fail(404, 'Skill not found');
        await bumpVersion(candidate._id);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.post('/cv', express.raw({ type: 'application/pdf', limit: MAX_CV_BYTES }), async (req, res, next) => {
    try {
        const buffer = req.body;

        if (!Buffer.isBuffer(buffer) || !buffer.length) throw fail(400, 'Send the PDF as the request body with Content-Type: application/pdf');
        if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw fail(400, 'File is not a PDF');

        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        // Never trust the client's file name for the path; keep a cleaned copy for display only.
        const displayName = String(req.get('x-file-name') || 'cv.pdf').replace(/[^\w.\- ]+/g, '_').slice(0, 100);
        let storagePath;
        if (env.STORAGE === 'mongo') {
            storagePath = await saveToDb(`cv-${sha256.slice(0, 16)}`, buffer, 'application/pdf');
        } else {
            storagePath = path.join(CV_DIR, `cv-${sha256.slice(0, 16)}.pdf`);
            await fs.mkdir(CV_DIR, { recursive: true, mode: 0o700 });
            await fs.writeFile(storagePath, buffer, { mode: 0o600 });
        }

        const candidate = await activeCandidate();
        candidate.cv = {
            fileName: displayName,
            storagePath,
            mimeType: 'application/pdf',
            sizeBytes: buffer.length,
            sha256,
            uploadedAt: new Date()
        };
        await candidate.save();

        res.status(201).json({ success: true, cv: publicCandidate(candidate).cv });
    } catch (error) {
        if (error.type === 'entity.too.large') return next(fail(413, 'CV must be 5 MB or smaller'));
        next(error);
    }
});

router.get('/cv', async (req, res, next) => {
    try {
        const candidate = await Candidate.findOne({ isActive: true }).lean();
        const storagePath = candidate?.cv?.storagePath;

        if (!storagePath || !(storagePath.startsWith(CV_DIR) || storagePath.startsWith(DB_PREFIX))) throw fail(404, 'No CV uploaded');

        if (storagePath.startsWith(DB_PREFIX)) {
            const content = await readStored(storagePath).catch(() => null);
            if (!content) throw fail(404, 'Stored CV file is missing; upload it again');
            res.attachment(candidate.cv.fileName || 'cv.pdf').type('application/pdf').send(content);
            return;
        }
        res.download(storagePath, candidate.cv.fileName || 'cv.pdf');
    } catch (error) {
        next(error);
    }
});

export default router;
