import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/*
 * Builds the Chrome Web Store / GitHub Release zip of the public extension:
 *   npm run extension:package  ->  dist/apply-assistant-<version>.zip
 * Only the files Chrome needs (no store graphics, docs or tests).
 */

const root = path.resolve('public-extension');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const out = path.resolve('dist', `apply-assistant-${version}.zip`);
const files = ['manifest.json', 'background.js', 'popup.html', 'popup.js', 'options.html', 'options.js', 'ui.css', 'lib', 'icons'];

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });
execFileSync('zip', ['-r', '-X', '-q', out, ...files, '-x', '*.DS_Store'], { cwd: root, stdio: 'inherit' });
console.log(`Created ${path.relative(process.cwd(), out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
