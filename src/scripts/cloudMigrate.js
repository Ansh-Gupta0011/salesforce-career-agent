import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import 'dotenv/config';

/*
 * One-time copy of your local data to the cloud database (MongoDB Atlas):
 *   1. every collection (jobs, profile, skills, applications, emails, settings…)
 *   2. your CV file and the (already encrypted) Gmail login, which are files on
 *      this Mac, into the database, because cloud servers keep no files.
 *
 *   npm run cloud:migrate            refuses if the cloud database already has jobs
 *   npm run cloud:migrate -- --force overwrite it
 *
 * Reads MONGODB_URI (local) and CLOUD_MONGODB_URI from .env. Never prints them.
 */

const local = process.env.MONGODB_URI;
const cloud = process.env.CLOUD_MONGODB_URI;
const force = process.argv.includes('--force');
const dbName = uri => new URL(uri.replace(/^mongodb\+srv:/, 'http:').replace(/^mongodb:/, 'http:')).pathname.slice(1);

if (!cloud || dbName(cloud) !== 'salesforce_career_agent') {
    console.error('Set CLOUD_MONGODB_URI in .env (Atlas connection string with /salesforce_career_agent before the "?").');
    process.exit(1);
}

function run(command, args, input) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
        let errors = '';
        child.stderr.on('data', chunk => { errors += chunk; });
        if (input) input.pipe(child.stdin);
        child.on('error', reject);
        child.on('close', code => (code === 0 ? resolve() : reject(new Error(`${command} failed (exit ${code}): ${errors.trim().split('\n').slice(-2).join(' ')}`))));
    });
}

const target = await mongoose.createConnection(cloud, { serverSelectionTimeoutMS: 15000 }).asPromise();
const existingJobs = await target.db.collection('jobs').countDocuments().catch(() => 0);
if (existingJobs && !force) {
    console.error(`The cloud database already has ${existingJobs} jobs. Run with -- --force to overwrite it.`);
    process.exit(1);
}

console.log('Copying collections to the cloud database…');
const dump = spawn('mongodump', ['--uri', local, '--archive', '--quiet'], { stdio: ['ignore', 'pipe', 'pipe'] });
const dumped = new Promise((resolve, reject) => dump.on('close', code => (code === 0 ? resolve() : reject(new Error(`mongodump failed (exit ${code})`)))));
await Promise.all([
    run('mongorestore', ['--uri', cloud, '--archive', '--drop', '--quiet', `--nsFrom=${dbName(local)}.*`, '--nsTo=salesforce_career_agent.*'], dump.stdout),
    dumped
]);

// Files that live on this Mac -> StoredFile documents.
const files = target.db.collection('storedfiles');
const candidates = target.db.collection('candidates');
const candidate = await candidates.findOne({ isActive: true });
const cvPath = candidate?.cv?.storagePath;
if (cvPath && !cvPath.startsWith('db:')) {
    const data = await fs.readFile(cvPath);
    const key = `cv-${(candidate.cv.sha256 || 'file').slice(0, 16)}`;
    await files.updateOne({ key }, { $set: { key, data, contentType: 'application/pdf', size: data.length, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
    await candidates.updateOne({ _id: candidate._id }, { $set: { 'cv.storagePath': `db:${key}` } });
    console.log(`CV copied (${Math.round(data.length / 1024)} KB).`);
}

const tokenFile = path.resolve('secrets', 'gmail-token.enc.json');
const envelope = await fs.readFile(tokenFile).catch(() => null);
if (envelope) {
    await files.updateOne({ key: 'gmail-token' }, { $set: { key: 'gmail-token', data: envelope, contentType: 'application/json', size: envelope.length, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
    console.log('Gmail login copied (still encrypted; the cloud needs the same TOKEN_ENCRYPTION_KEY).');
}

const counts = {};
for (const name of ['jobs', 'candidates', 'skills', 'applications', 'outreaches', 'hrcontacts', 'settings']) {
    counts[name] = await target.db.collection(name).countDocuments();
}
console.log('Cloud database now has:', counts);
await target.close();
process.exit(0);
