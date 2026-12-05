import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

/*
 * Copies your Career Agent profile (+ CV) into a file the public
 * "Apply Assistant" extension can load: Options → Your data → Restore a backup.
 *
 *   npm run extension:profile
 *
 * Writes dist/apply-assistant-my-profile.json (git-ignored: it holds your
 * phone number and CV). Only facts already in your profile are used; fields the
 * agent doesn't know (LinkedIn, current company, PIN…) stay blank for you to fill.
 * Your applications in the extension are not touched.
 */

const number = value => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));

/** Pure: agent profile → Apply Assistant backup object. */
export function toApplyAssistantBackup({ candidate, skills = [], cv = null }) {
    const skillNames = [...new Set(skills.map(skill => (typeof skill === 'string' ? skill : skill.name)).filter(Boolean))].slice(0, 40);
    const city = (candidate.preferredLocations || []).find(location => !/remote/i.test(location)) || '';
    const role = candidate.currentRole || candidate.headline || '';
    const salesforceYears = number(candidate.salesforceExperienceYears);

    const profile = {
        fullName: candidate.fullName || '',
        email: candidate.email || '',
        phone: candidate.phone || '',
        city,
        state: '',
        country: (candidate.expectedCtc?.currency || 'INR') === 'INR' ? 'India' : '',
        pincode: '',
        currentRole: role,
        currentCompany: '',
        primaryField: salesforceYears !== null ? 'Salesforce' : '',
        totalExperienceYears: number(candidate.totalExperienceYears),
        relevantExperienceYears: salesforceYears,
        qualification: candidate.qualification || '',
        noticePeriodDays: number(candidate.noticePeriodDays),
        currentCtcLpa: null,
        expectedCtcLpa: number(candidate.expectedCtc?.maxLpa ?? candidate.expectedCtc?.minLpa),
        skills: skillNames,
        linkedin: '',
        github: '',
        portfolio: '',
        coverNote: ''
    };

    const backup = { app: 'apply-assistant', version: 1, profile };
    if (cv) backup.cv = cv;
    return backup;
}

async function main() {
    await import('dotenv/config');
    const { env } = await import('../config/env.js');
    const { connectDatabase } = await import('../config/database.js');
    const { loadCandidateContext } = await import('../services/analysis/candidateContext.js');
    const { readStored } = await import('../services/storage/fileStore.js');

    await connectDatabase(env.MONGODB_URI);
    try {
        const { candidate, skills } = await loadCandidateContext();
        let cv = null;
        if (candidate.cv?.storagePath) {
            const buffer = await readStored(candidate.cv.storagePath);
            cv = {
                name: candidate.cv.fileName || 'CV.pdf',
                type: candidate.cv.mimeType || 'application/pdf',
                size: buffer.length,
                base64: buffer.toString('base64'),
                savedAt: new Date().toISOString()
            };
        }

        const backup = toApplyAssistantBackup({ candidate, skills, cv });
        const out = path.resolve(fileURLToPath(new URL('../../dist/', import.meta.url)), 'apply-assistant-my-profile.json');
        await fs.mkdir(path.dirname(out), { recursive: true });
        await fs.writeFile(out, JSON.stringify(backup, null, 2), { mode: 0o600 });

        const blank = Object.entries(backup.profile).filter(([, value]) => value === '' || value === null).map(([key]) => key);
        console.log(`Wrote ${path.relative(process.cwd(), out)}`);
        console.log(`  profile: ${backup.profile.fullName || '(no name)'} · ${backup.profile.skills.length} skills · CV: ${cv ? cv.name : 'none'}`);
        if (blank.length) console.log(`  not in your agent profile, fill in the extension: ${blank.join(', ')}`);
        console.log('Load it: extension icon → right-click → Options → Your data → Restore a backup.');
    } finally {
        await mongoose.disconnect();
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => {
        console.error(error.message);
        process.exit(1);
    });
}
