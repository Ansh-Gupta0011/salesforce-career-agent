import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDatabase } from '../config/database.js';
import { Candidate, Skill } from '../models/index.js';
import { normalizeSkillName } from '../models/Skill.js';
import { baselineProfile, baselineSkills } from '../config/candidateBaseline.js';

/*
 * Seeds the baseline candidate profile from the project spec.
 * Safe to re-run: it never overwrites an existing profile or skill.
 *
 *   npm run seed
 */

// Single source of truth shared with the analyzer's fallback context.
const { profileVersion: _unused, ...baseline } = baselineProfile;
const skills = baselineSkills;

async function seed() {
    await connectDatabase(env.MONGODB_URI);

    let candidate = await Candidate.findOne({ isActive: true });
    let candidateCreated = false;

    if (!candidate) {
        candidate = await Candidate.create(baseline);
        candidateCreated = true;
    }

    let skillsCreated = 0;

    for (const [name, category, aliases] of skills) {
        const result = await Skill.updateOne(
            { candidate: candidate._id, normalizedName: normalizeSkillName(name) },
            {
                $setOnInsert: {
                    candidate: candidate._id,
                    name,
                    normalizedName: normalizeSkillName(name),
                    category,
                    aliases,
                    source: 'seed'
                }
            },
            { upsert: true }
        );

        skillsCreated += result.upsertedCount;
    }

    console.log({
        candidateId: String(candidate._id),
        candidateCreated,
        skillsCreated,
        totalSkills: await Skill.countDocuments({ candidate: candidate._id })
    });

    await mongoose.disconnect();
}

seed().catch(async error => {
    console.error('Seed failed:', error.message);
    await mongoose.disconnect();
    process.exitCode = 1;
});
