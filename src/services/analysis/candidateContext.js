import mongoose from 'mongoose';
import { Candidate, Skill } from '../../models/index.js';
import { baselineProfile, baselineSkills } from '../../config/candidateBaseline.js';

/*
 * Loads the active candidate profile + skills used for matching.
 * Falls back to the spec baseline only when explicitly allowed
 * (e.g. the scoring endpoint without a database).
 */

export function baselineContext() {
    return {
        candidate: { ...baselineProfile },
        skills: baselineSkills.map(([name, , aliases]) => ({ name, aliases })),
        source: 'baseline'
    };
}

export async function loadCandidateContext({ allowBaseline = false } = {}) {
    if (mongoose.connection.readyState !== 1) {
        if (allowBaseline) return baselineContext();
        throw new Error('Database not connected');
    }

    const candidate = await Candidate.findOne({ isActive: true }).lean();

    if (!candidate) {
        if (allowBaseline) return baselineContext();
        throw new Error('No active candidate profile. Run: npm run seed');
    }

    const skills = await Skill.find({ candidate: candidate._id }).select('name aliases').lean();

    return { candidate, skills, source: 'database' };
}
