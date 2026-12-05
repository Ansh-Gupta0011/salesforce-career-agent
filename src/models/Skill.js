import mongoose from 'mongoose';
import { SKILL_CATEGORIES, SKILL_PROFICIENCY } from './constants.js';

/*
 * One document per candidate skill.
 * normalizedName is what the matcher compares against.
 */

export function normalizeSkillName(name = '') {
    return String(name)
        .toLowerCase()
        .replace(/[^a-z0-9+#.]+/g, ' ')
        .trim();
}

const skillSchema = new mongoose.Schema({
    candidate: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Candidate',
        required: true
    },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    normalizedName: { type: String, required: true },
    aliases: {
        type: [{ type: String, trim: true, lowercase: true }],
        default: []
    },
    category: { type: String, enum: SKILL_CATEGORIES, default: 'Other' },
    proficiency: { type: String, enum: SKILL_PROFICIENCY, default: 'Intermediate' },
    yearsUsed: { type: Number, min: 0, max: 50 },
    // Where this skill is proven (CV line, project). Used by the
    // outreach validator so emails never claim unsupported skills.
    evidence: { type: String, trim: true, maxlength: 500 },
    source: { type: String, enum: ['manual', 'cv', 'seed'], default: 'manual' }
}, { timestamps: true });

skillSchema.pre('validate', function setNormalizedName() {
    if (this.name) {
        this.normalizedName = normalizeSkillName(this.name);
    }
});

skillSchema.index({ candidate: 1, normalizedName: 1 }, { unique: true });

export default mongoose.models.Skill || mongoose.model('Skill', skillSchema);
