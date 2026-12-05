import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Writes secrets/render.env (git-ignored): every setting the cloud copy needs,
 * ready for Render → Environment → "Add from .env". Nothing secret is printed.
 *
 *   npm run cloud:prepare -- --url=https://salesforce-career-agent.onrender.com
 *
 * Needs CLOUD_MONGODB_URI=... (MongoDB Atlas, ending in /salesforce_career_agent) in .env.
 * A dashboard password is generated once (CLOUD_APP_PASSWORD in .env) unless you set your own.
 */

const root = process.cwd();
const envPath = path.join(root, '.env');
const outPath = path.join(root, 'secrets', 'render.env');

const url = process.argv.find(arg => arg.startsWith('--url='))?.slice(6);
if (!url || !/^https:\/\/[^/]+$/.test(url.replace(/\/$/, ''))) {
    console.error('Give the Render address: npm run cloud:prepare -- --url=https://<name>.onrender.com');
    process.exit(1);
}
const appUrl = url.replace(/\/$/, '');

let envText = fs.readFileSync(envPath, 'utf8');
const local = Object.fromEntries(envText.split('\n')
    .map(line => line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value.trim().replace(/^["']|["']$/g, '')]));

if (!/^mongodb(\+srv)?:\/\/.+\/salesforce_career_agent(\?.*)?$/.test(local.CLOUD_MONGODB_URI || '')) {
    console.error('Add CLOUD_MONGODB_URI to .env: your Atlas connection string, with /salesforce_career_agent before the "?".');
    process.exit(1);
}

// One stable dashboard password, kept in your local .env so you can look it up.
if (!local.CLOUD_APP_PASSWORD) {
    local.CLOUD_APP_PASSWORD = crypto.randomBytes(12).toString('base64url');
    envText = `${envText.replace(/\n*$/, '\n')}CLOUD_APP_PASSWORD=${local.CLOUD_APP_PASSWORD}\n`;
    fs.writeFileSync(envPath, envText, { mode: 0o600 });
}

// Local-only settings stay behind; render.yaml sets the cloud ones.
const SKIP = new Set(['PORT', 'NODE_ENV', 'MONGODB_URI', 'CLOUD_MONGODB_URI', 'CLOUD_APP_PASSWORD', 'CV_PATH', 'HOST',
    'SERVE_CLIENT', 'STORAGE', 'TRUST_PROXY', 'SCHEDULER_ENABLED', 'APP_URL', 'APP_PASSWORD', 'SESSION_SECRET', 'GOOGLE_REDIRECT_URI']);
const lines = Object.entries(local).filter(([key, value]) => !SKIP.has(key) && value !== '').map(([key, value]) => `${key}=${value}`);
lines.push(
    `MONGODB_URI=${local.CLOUD_MONGODB_URI}`,
    `APP_URL=${appUrl}`,
    `APP_PASSWORD=${local.CLOUD_APP_PASSWORD}`,
    `SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}`,
    `GOOGLE_REDIRECT_URI=${appUrl}/api/auth/google/callback`
);

fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });
fs.writeFileSync(outPath, `${lines.join('\n')}\n`, { mode: 0o600 });

console.log(`Wrote secrets/render.env with ${lines.length} settings (values not shown).`);
console.log('Settings included:', lines.map(line => line.split('=')[0]).join(', '));
console.log(`\nDashboard password: in .env as CLOUD_APP_PASSWORD (open .env to read it).`);
console.log(`Add this to Google Cloud → Credentials → your OAuth client → Authorized redirect URIs:\n  ${appUrl}/api/auth/google/callback`);
