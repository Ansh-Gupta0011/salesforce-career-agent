import fs from 'node:fs/promises';
import StoredFile from '../../models/StoredFile.js';

/*
 * One place that knows where private files live.
 * A storagePath of "db:<key>" means the StoredFile collection; anything else is a disk path.
 */

export const DB_PREFIX = 'db:';

export async function saveToDb(key, buffer, contentType) {
    await StoredFile.updateOne({ key }, { $set: { data: buffer, contentType, size: buffer.length } }, { upsert: true });
    return `${DB_PREFIX}${key}`;
}

export async function readStored(storagePath) {
    if (String(storagePath).startsWith(DB_PREFIX)) {
        const file = await StoredFile.findOne({ key: storagePath.slice(DB_PREFIX.length) }).lean();
        if (!file) throw Object.assign(new Error('Stored file is missing'), { code: 'ENOENT' });
        return Buffer.from(file.data.buffer ?? file.data);
    }
    return fs.readFile(storagePath);
}

export async function removeFromDb(key) {
    await StoredFile.deleteOne({ key });
}
