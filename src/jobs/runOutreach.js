import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDatabase } from '../config/database.js';
import { connectionStatus } from '../integrations/gmail/auth.js';
import { getGmailClient } from '../integrations/gmail/gmailClient.js';
import { createContactResolver } from '../services/contacts/contactResolver.js';
import { runOutreach } from '../services/outreach/outreachAgent.js';
import { runReplySync } from '../services/outreach/replySync.js';
import { createHttpClient } from '../utils/http.js';

/*
 *   npm run outreach              preview: who would be emailed (nothing sent/written)
 *   npm run outreach -- --apply   create drafts / send per OUTREACH_MODE
 *   npm run replies               preview reply sync
 *   npm run replies -- --apply    update statuses from Gmail
 */

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const task = args.includes('--replies') ? 'replies' : 'outreach';

async function main() {
    await connectDatabase(env.MONGODB_URI);

    try {
        const status = await connectionStatus().catch(() => ({ connected: false }));
        const gmail = status.connected ? await getGmailClient() : null;

        if (task === 'replies') {
            const summary = await runReplySync({ gmail, dryRun: !apply, followUpDays: env.OUTREACH_FOLLOW_UP_DAYS });
            console.log(summary);
            return;
        }

        const summary = await runOutreach({
            dryRun: !apply,
            gmail,
            gmailStatus: status,
            resolver: createContactResolver({ http: createHttpClient({ minIntervalMs: 1000, timeout: 15000 }), env })
        });

        console.log(`\n=== Outreach ${summary.mode} — mode: ${summary.outreachMode}, status: ${summary.status} ===`);
        if (summary.problems.length) console.log('Problems:\n - ' + summary.problems.join('\n - '));
        console.log({ capacity: summary.capacity, sent: summary.sent, drafted: summary.drafted, followUps: summary.followUps, failed: summary.failed, noContact: summary.noContact });
        console.table(summary.plan.map(item => ({ action: item.action, title: item.title?.slice(0, 40), company: item.company, to: item.to || '', why: (item.reason || '').slice(0, 60) })));
        if (summary.status === 'blocked' || summary.status === 'failed') process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(async error => {
    console.error('Outreach failed:', error.message);
    await mongoose.disconnect();
    process.exitCode = 1;
});
