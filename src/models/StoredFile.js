import mongoose from 'mongoose';

/*
 * Small private files kept in the database instead of on disk (STORAGE=mongo),
 * because cloud servers lose their files on every restart:
 *   cv-<hash>     the candidate's CV (PDF)
 *   gmail-token   the Gmail login, already AES-256-GCM encrypted
 */

const storedFileSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true, maxlength: 100 },
    contentType: { type: String, default: 'application/octet-stream' },
    data: { type: Buffer, required: true },
    size: Number
}, { timestamps: true });

export default mongoose.models.StoredFile || mongoose.model('StoredFile', storedFileSchema);
