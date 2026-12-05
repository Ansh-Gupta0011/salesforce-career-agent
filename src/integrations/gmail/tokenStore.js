import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import StoredFile from '../../models/StoredFile.js';

/*
 * Stores the Gmail OAuth token encrypted at rest (AES-256-GCM).
 * File: secrets/gmail-token.enc.json (git-ignored, mode 0600).
 */

const DEFAULT_PATH = path.resolve(process.cwd(), 'secrets', 'gmail-token.enc.json');

function keyFrom(hex) {
    if (!/^[a-f0-9]{64}$/i.test(hex || '')) {
        throw new Error(
            'TOKEN_ENCRYPTION_KEY must be set to 64 hex characters. Generate one with:\n'
            + '  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
        );
    }

    return Buffer.from(hex, 'hex');
}

export function encrypt(payload, hexKey) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(hexKey), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);

    return {
        v: 1,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: data.toString('base64')
    };
}

export function decrypt(envelope, hexKey) {
    const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        keyFrom(hexKey),
        Buffer.from(envelope.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));

    const plain = Buffer.concat([
        decipher.update(Buffer.from(envelope.data, 'base64')),
        decipher.final()
    ]);

    return JSON.parse(plain.toString('utf8'));
}

/** Same encrypted envelope, kept in the database (STORAGE=mongo, for cloud hosting). */
export function createDbTokenStore({ hexKey, key = 'gmail-token' } = {}) {
    return {
        filePath: `db:${key}`,
        async load() {
            const file = await StoredFile.findOne({ key }).lean();
            if (!file) return null;
            return decrypt(JSON.parse(Buffer.from(file.data.buffer ?? file.data).toString('utf8')), hexKey);
        },
        async save(tokens) {
            const data = Buffer.from(JSON.stringify(encrypt(tokens, hexKey)), 'utf8');
            await StoredFile.updateOne({ key }, { $set: { data, contentType: 'application/json', size: data.length } }, { upsert: true });
        },
        async clear() {
            await StoredFile.deleteOne({ key });
        }
    };
}

export function createTokenStore({ hexKey, filePath = DEFAULT_PATH } = {}) {
    return {
        filePath,

        async load() {
            try {
                const raw = await fs.readFile(filePath, 'utf8');
                return decrypt(JSON.parse(raw), hexKey);
            } catch (error) {
                if (error.code === 'ENOENT') return null;
                throw error;
            }
        },

        async save(tokens) {
            await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
            await fs.writeFile(filePath, JSON.stringify(encrypt(tokens, hexKey)), { mode: 0o600 });
        },

        async clear() {
            await fs.rm(filePath, { force: true });
        }
    };
}
