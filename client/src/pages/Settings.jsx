import { useEffect, useState } from 'react';
import { apiSend } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { ErrorBox, Loading } from '../components/ui.jsx';
import { relativeDate } from '../utils/format.js';

const AGENTS = [
    { key: 'discovery', label: 'Find new jobs', hint: 'Salesforce Careers, Gmail job alerts, Adzuna/Jooble (if keys set)' },
    { key: 'analysis', label: 'Score jobs', hint: 'Rules + AI cross-check (limited per run)' },
    { key: 'outreach', label: 'Email HR', hint: 'Drafts or sends, within all outreach limits' },
    { key: 'replies', label: 'Check Gmail replies', hint: 'Replies, bounces, drafts you sent' }
];

const RUN_NAMES = { discovery: 'Find new jobs', analyzer: 'Score jobs', outreach: 'Email HR', reply_sync: 'Check replies' };
const RUN_TONE = { success: ['good', '✓'], partial: ['warn', '!'], failed: ['bad', '✕'], running: ['info', '…'] };

// "30 10 * * 1-5" <-> { time: "10:30", weekdays: true }. Anything else is edited as raw text.
function cronToTime(expression = '') {
    const match = expression.trim().match(/^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5)$/);
    if (!match) return null;
    return { time: `${match[2].padStart(2, '0')}:${match[1].padStart(2, '0')}`, weekdays: match[3] === '1-5' };
}
const timeToCron = ({ time, weekdays }) => {
    const [hours, minutes] = time.split(':').map(Number);
    return `${minutes} ${hours} * * ${weekdays ? '1-5' : '*'}`;
};

function summaryText(run) {
    const stats = run.stats || {};
    if (run.failures?.length) return run.failures[0].message;
    if (run.agent === 'discovery') return `${stats.totals?.inserted ?? 0} new, ${stats.totals?.updated ?? 0} updated`;
    if (run.agent === 'analyzer') return `${stats.analyzed ?? 0} scored${stats.llm?.calls ? `, ${stats.llm.calls} AI calls` : ''}`;
    if (run.agent === 'outreach') return `${stats.sent ?? 0} sent, ${stats.drafted ?? 0} drafted, ${stats.followUps ?? 0} follow-ups`;
    if (run.agent === 'reply_sync') return `${stats.replies ?? 0} replies, ${stats.bounces ?? 0} bounces`;
    return '';
}

function toForm(settings) {
    const schedule = Object.fromEntries(['discovery', 'analysis', 'outreach', 'replies'].map(agent => {
        const simple = cronToTime(settings.scheduler[agent]);
        return [agent, simple ? { ...simple, raw: null } : { time: '', weekdays: false, raw: settings.scheduler[agent] }];
    }));
    return {
        mode: settings.outreach.mode,
        dailyCap: settings.outreach.dailyCap,
        windowStart: settings.outreach.sendWindow.split('-')[0],
        windowEnd: settings.outreach.sendWindow.split('-')[1],
        minScore: settings.outreach.minScore,
        recommendations: settings.outreach.recommendations,
        followUpDays: settings.outreach.followUpDays,
        keywords: settings.search.keywords.join(', '),
        locations: settings.search.locations.join(', '),
        maxDaysOld: settings.search.maxDaysOld,
        maxCallsPerRun: settings.llm.maxCallsPerRun,
        schedulerEnabled: settings.scheduler.enabled,
        watchEnabled: settings.watch.enabled,
        notifyDesktop: settings.watch.notifyDesktop,
        notifyEmail: settings.watch.notifyEmail,
        schedule
    };
}

function toPayload(form) {
    const list = text => text.split(',').map(item => item.trim()).filter(Boolean);
    return {
        outreach: {
            mode: form.mode,
            dailyCap: Number(form.dailyCap),
            sendWindow: `${form.windowStart}-${form.windowEnd}`,
            minScore: Number(form.minScore),
            recommendations: form.recommendations,
            followUpDays: Number(form.followUpDays)
        },
        search: { keywords: list(form.keywords), locations: list(form.locations), maxDaysOld: Number(form.maxDaysOld) },
        llm: { maxCallsPerRun: Number(form.maxCallsPerRun) },
        watch: { enabled: form.watchEnabled, notifyDesktop: form.notifyDesktop, notifyEmail: form.notifyEmail },
        scheduler: {
            enabled: form.schedulerEnabled,
            ...Object.fromEntries(Object.entries(form.schedule).map(([agent, value]) => [agent, value.raw ?? timeToCron(value)]))
        }
    };
}

export default function Settings() {
    const settings = useApi('/settings');
    const schedule = useApi('/settings/schedule');
    const runs = useApi('/settings/runs?limit=30');
    const gmail = useApi('/auth/google/status');
    const [form, setForm] = useState(null);
    const [message, setMessage] = useState(null);
    const [busy, setBusy] = useState(null);

    useEffect(() => {
        if (settings.data?.settings) setForm(toForm(settings.data.settings));
    }, [settings.data]);

    if (settings.loading && !settings.data) return <Loading />;
    if (settings.error) return <ErrorBox message={settings.error} onRetry={settings.reload} />;
    if (!form) return <Loading />;

    const set = (key, value) => setForm({ ...form, [key]: value });
    const setSchedule = (agent, patch) => setForm({ ...form, schedule: { ...form.schedule, [agent]: { ...form.schedule[agent], ...patch } } });

    const save = async event => {
        event.preventDefault();
        if (form.mode === 'auto' && settings.data.settings.outreach.mode !== 'auto'
            && !window.confirm('Auto mode SENDS emails to HR from your Gmail without asking each time (within the daily limit and send window). Continue?')) return;
        setBusy('save');
        const result = await apiSend('PUT', '/settings', toPayload(form));
        setBusy(null);
        setMessage(result.ok ? { ok: 'Settings saved. The schedule has been updated.' } : { error: result.body.message });
        if (result.ok) { settings.reload(); schedule.reload(); }
    };

    const runNow = async agent => {
        setBusy(agent);
        setMessage(null);
        const result = await apiSend('POST', `/settings/runs/${agent}`, undefined, { timeout: 15 * 60 * 1000 });
        setBusy(null);
        const status = result.body.result?.status || (result.ok ? 'done' : 'failed');
        setMessage(result.ok
            ? { ok: agent === 'watch'
                ? `Checked: ${result.body.result?.notified?.drafts ?? 0} email(s) ready, ${result.body.result?.notified?.matches ?? 0} other new match(es).`
                : `${agent === 'pipeline' ? 'Find & score' : AGENTS.find(item => item.key === agent)?.label}: ${status}.` }
            : { error: result.body.result?.summary?.reason || result.body.result?.summary?.error || result.body.message || `Run ${status}` });
        runs.reload();
        schedule.reload();
    };

    const nextRun = agent => schedule.data?.jobs?.find(job => job.agent === agent)?.nextRun;

    return (
        <section>
            <h1>Settings</h1>

            {message?.ok && <div className="card notice good" role="status">{message.ok}</div>}
            {message?.error && <ErrorBox message={message.error} />}

            <form onSubmit={save}>
                <div className="card form">
                    <h2>Hourly job watch</h2>
                    <label className="check toggle">
                        <input type="checkbox" checked={form.watchEnabled} onChange={event => set('watchEnabled', event.target.checked)} />
                        Every hour: find new jobs, score them, put an HR email for each good match in Gmail Drafts, and tell me right away
                    </label>
                    <label className="check">
                        <input type="checkbox" checked={form.notifyDesktop} disabled={!form.watchEnabled} onChange={event => set('notifyDesktop', event.target.checked)} />
                        Mac notification
                    </label>
                    <label className="check">
                        <input type="checkbox" checked={form.notifyEmail} disabled={!form.watchEnabled} onChange={event => set('notifyEmail', event.target.checked)} />
                        Email to myself (shows on my phone), with a link to send each draft
                    </label>
                    <p className="muted small">Runs at :05 past every hour while “Run the agent automatically” below is on and the Mac is awake. It never sends to HR by itself: you open the draft and press Send.</p>
                    <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => runNow('watch')}>{busy === 'watch' ? 'Checking…' : 'Check for new jobs now'}</button>
                </div>

                <div className="card form">
                    <h2>Daily automation</h2>
                    <label className="check toggle">
                        <input type="checkbox" checked={form.schedulerEnabled} onChange={event => set('schedulerEnabled', event.target.checked)} />
                        Run the agent automatically every day (while the agent is running on this Mac)
                    </label>
                    <table className="data-table">
                        <thead><tr><th>Task</th><th>Time (India)</th><th>Days</th><th>Next run</th></tr></thead>
                        <tbody>
                            {AGENTS.map(agent => {
                                const value = form.schedule[agent.key];
                                return (
                                    <tr key={agent.key}>
                                        <td>{agent.label}<div className="muted small">{agent.hint}</div></td>
                                        <td>
                                            {value.raw !== null
                                                ? <input aria-label={`${agent.label} schedule`} value={value.raw} onChange={event => setSchedule(agent.key, { raw: event.target.value })} />
                                                : <input type="time" aria-label={`${agent.label} time`} required value={value.time} onChange={event => setSchedule(agent.key, { time: event.target.value })} />}
                                        </td>
                                        <td>
                                            {value.raw === null && (
                                                <select aria-label={`${agent.label} days`} value={value.weekdays ? 'weekdays' : 'daily'} onChange={event => setSchedule(agent.key, { weekdays: event.target.value === 'weekdays' })}>
                                                    <option value="daily">Every day</option>
                                                    <option value="weekdays">Mon–Fri</option>
                                                </select>
                                            )}
                                        </td>
                                        <td className="small">{form.schedulerEnabled && nextRun(agent.key) ? new Date(nextRun(agent.key)).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                    <p className="muted small">If the Mac was asleep at a scheduled time, missed tasks run within 30 minutes of waking (email sending still only inside its send window).</p>
                </div>

                <div className="card form">
                    <h2>HR outreach</h2>
                    <div className="form-grid">
                        <label>Mode
                            <select value={form.mode} onChange={event => set('mode', event.target.value)}>
                                <option value="draft">Drafts only (you approve each email)</option>
                                <option value="auto">Auto-send (within limits)</option>
                            </select>
                        </label>
                        <label>Emails per day (max 50)<input type="number" min="0" max="50" value={form.dailyCap} onChange={event => set('dailyCap', event.target.value)} /></label>
                        <label>Send window start<input type="time" value={form.windowStart} onChange={event => set('windowStart', event.target.value)} /></label>
                        <label>Send window end<input type="time" value={form.windowEnd} onChange={event => set('windowEnd', event.target.value)} /></label>
                        <label>Minimum match score<input type="number" min="0" max="100" value={form.minScore} onChange={event => set('minScore', event.target.value)} /></label>
                        <label>Follow-up after (days)<input type="number" min="2" max="30" value={form.followUpDays} onChange={event => set('followUpDays', event.target.value)} /></label>
                    </div>
                    <fieldset className="filter-row">
                        <legend className="small muted">Email HR for</legend>
                        {['Strong Match', 'Possible Match', 'Stretch Role'].map(name => (
                            <label key={name} className="check">
                                <input
                                    type="checkbox"
                                    checked={form.recommendations.includes(name)}
                                    onChange={() => set('recommendations', form.recommendations.includes(name)
                                        ? form.recommendations.filter(item => item !== name)
                                        : [...form.recommendations, name])}
                                />
                                {name}
                            </label>
                        ))}
                    </fieldset>
                </div>

                <div className="card form">
                    <h2>Job search</h2>
                    <div className="form-grid">
                        <label className="wide">Keywords (comma separated)<input value={form.keywords} onChange={event => set('keywords', event.target.value)} /></label>
                        <label className="wide">Locations (comma separated)<input value={form.locations} onChange={event => set('locations', event.target.value)} /></label>
                        <label>Ignore jobs older than (days)<input type="number" min="1" max="60" value={form.maxDaysOld} onChange={event => set('maxDaysOld', event.target.value)} /></label>
                        <label>AI calls per scoring run<input type="number" min="0" max="2000" value={form.maxCallsPerRun} onChange={event => set('maxCallsPerRun', event.target.value)} /></label>
                    </div>
                    <p className="muted small">Keywords and locations apply to Adzuna and Jooble. For LinkedIn/Naukri/Indeed, set the same searches as email alerts on those sites. Gemini’s free tier allows only a few calls per day; about 10 per run is safe.</p>
                </div>

                <button type="submit" className="btn primary" disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save settings'}</button>
            </form>

            <div className="card" style={{ marginTop: '1rem' }}>
                <h2>Run now</h2>
                <div className="filter-row">
                    <button type="button" className="btn primary" disabled={Boolean(busy)} onClick={() => runNow('pipeline')}>{busy === 'pipeline' ? 'Working…' : 'Find & score jobs'}</button>
                    {AGENTS.map(agent => (
                        <button key={agent.key} type="button" className="btn" disabled={Boolean(busy)} onClick={() => runNow(agent.key)}>
                            {busy === agent.key ? 'Working…' : agent.label}
                        </button>
                    ))}
                </div>
                <p className="muted small">
                    Gmail: {gmail.data?.connected ? (gmail.data.missingScopes?.length ? 'connected, needs reconnect' : 'connected') : 'not connected'}
                    {' · '}<a href="/api/auth/google/start">{gmail.data?.connected ? 'Reconnect Gmail' : 'Connect Gmail'}</a>
                </p>
            </div>

            <div className="card">
                <div className="card-head">
                    <h2>Recent activity</h2>
                    <button type="button" className="btn small" onClick={runs.reload}>Refresh</button>
                </div>
                {runs.loading && !runs.data && <Loading />}
                {runs.data && !runs.data.runs.length && <p className="muted small">Nothing has run yet.</p>}
                {runs.data?.runs.length > 0 && (
                    <table className="data-table">
                        <thead><tr><th>Task</th><th>Result</th><th>When</th><th>Took</th><th>Details</th></tr></thead>
                        <tbody>
                            {runs.data.runs.map(run => {
                                const [tone, icon] = RUN_TONE[run.status] || RUN_TONE.running;
                                return (
                                    <tr key={run._id}>
                                        <td>{RUN_NAMES[run.agent] || run.agent}<div className="muted small">{run.trigger === 'cron' ? 'scheduled' : run.trigger === 'api' ? 'from dashboard' : 'manual'}</div></td>
                                        <td><span className={`badge ${tone}`}><span aria-hidden="true">{icon}</span>{run.stats?.blocked ? 'blocked' : run.status}</span></td>
                                        <td className="small">{relativeDate(run.startedAt)}<div className="muted">{new Date(run.startedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</div></td>
                                        <td className="small">{run.durationMs ? `${Math.max(1, Math.round(run.durationMs / 1000))}s` : '—'}</td>
                                        <td className="small">{summaryText(run)}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>
        </section>
    );
}
