import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/*
 * Optional: start the Career Agent automatically when you log in to your Mac
 * (macOS launchd). It runs `node src/server.js` with the dashboard included,
 * restarts it if it crashes, and writes logs to logs/autostart.*.log.
 *
 *   npm run autostart -- install     build dashboard, install + start
 *   npm run autostart -- status
 *   npm run autostart -- uninstall   stop + remove
 *
 * Nothing outside ~/Library/LaunchAgents and this project is touched.
 */

const LABEL = 'com.careeragent.server';
const root = process.cwd();
const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const domain = `gui/${process.getuid()}`;
const command = process.argv[2] || 'status';

const xml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function plist() {
    const nodeBin = process.execPath;
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array><string>${xml(nodeBin)}</string><string>${xml(path.join(root, 'src', 'server.js'))}</string></array>
    <key>WorkingDirectory</key><string>${xml(root)}</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>SERVE_CLIENT</key><string>true</string>
        <key>PATH</key><string>${xml(`${path.dirname(nodeBin)}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`)}</string>
    </dict>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
    <key>ThrottleInterval</key><integer>30</integer>
    <key>StandardOutPath</key><string>${xml(path.join(root, 'logs', 'autostart.out.log'))}</string>
    <key>StandardErrorPath</key><string>${xml(path.join(root, 'logs', 'autostart.err.log'))}</string>
</dict>
</plist>
`;
}

function launchctl(...args) {
    try {
        return execFileSync('launchctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
        return error.stdout || error.stderr || error.message;
    }
}

const isLoaded = () => !/could not find service/i.test(launchctl('print', `${domain}/${LABEL}`));
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// bootstrap right after bootout can fail while the old copy is still stopping: wait, retry, and say so if it never loads.
function load() {
    for (let attempt = 0; attempt < 10 && !isLoaded(); attempt++) {
        launchctl('bootstrap', domain, plistPath);
        if (!isLoaded()) pause(1000);
    }
    return isLoaded();
}

if (process.platform !== 'darwin') {
    console.error('Autostart is only available on macOS.');
    process.exit(1);
}

if (command === 'install') {
    console.log('Building the dashboard…');
    execFileSync('npm', ['run', 'client:build'], { cwd: root, stdio: 'inherit' });
    fs.mkdirSync(path.dirname(plistPath), { recursive: true });
    fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
    launchctl('bootout', `${domain}/${LABEL}`);
    fs.writeFileSync(plistPath, plist(), { mode: 0o644 });
    if (!load()) {
        console.error('Installed, but macOS did not start it. Run: npm run autostart -- start');
        process.exit(1);
    }
    console.log(`Installed and running. Career Agent now starts when you log in: http://localhost:5050`);
    console.log('Stop any "npm run dev" copy first — only one can use port 5050.');
} else if (command === 'start') {
    if (!fs.existsSync(plistPath)) {
        console.error('Not installed. Run: npm run autostart -- install');
        process.exit(1);
    }
    console.log(load() ? 'Started: http://localhost:5050' : 'macOS refused to start it. See logs/autostart.err.log');
} else if (command === 'uninstall') {
    launchctl('bootout', `${domain}/${LABEL}`);
    fs.rmSync(plistPath, { force: true });
    console.log('Removed. Career Agent will no longer start automatically.');
} else {
    const installed = fs.existsSync(plistPath);
    const info = installed ? launchctl('print', `${domain}/${LABEL}`) : '';
    const state = info.match(/state = (\w+)/)?.[1] || (installed ? 'not loaded' : 'not installed');
    console.log(`Autostart: ${installed ? 'installed' : 'not installed'} (${state})`);
    if (state === 'not loaded') console.log('It is installed but stopped. Start it with: npm run autostart -- start');
}
