import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiSend } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { Empty, ErrorBox, Loading } from '../components/ui.jsx';
import { relativeDate } from '../utils/format.js';
import PostApply from '../components/PostApply.jsx';

const STATUS_STYLE = {
    queued: ['neutral', '…'],
    drafted: ['info', '✎'],
    sent: ['good', '✓'],
    replied: ['good', '↩'],
    bounced: ['bad', '✕'],
    failed: ['bad', '!'],
    cancelled: ['neutral', '–']
};

const ACTION_TEXT = {
    send: 'Send', draft: 'Draft', skip: 'Skip', ready_to_apply: 'Apply on site'
};

function StatusBadge({ status }) {
    const [tone, icon] = STATUS_STYLE[status] || STATUS_STYLE.queued;
    return <span className={`badge ${tone}`}><span aria-hidden="true">{icon}</span>{status}</span>;
}

export default function Outreach() {
    const readiness = useApi('/outreach/readiness');
    const log = useApi('/outreach');
    const [busy, setBusy] = useState(null);
    const [preview, setPreview] = useState(null);
    const [message, setMessage] = useState(null);

    const call = async (label, method, path) => {
        setBusy(label);
        setMessage(null);
        const result = await apiSend(method, path);
        setBusy(null);
        if (!result.ok) {
            setMessage({ error: result.body.summary?.problems?.join('; ') || result.body.message || 'Request failed' });
        }
        log.reload();
        readiness.reload();
        return result;
    };

    const runPreview = async () => {
        const result = await call('preview', 'POST', '/outreach/preview');
        if (result.ok) setPreview(result.body.summary);
    };

    const runNow = async () => {
        const mode = readiness.data?.settings.mode;
        const text = mode === 'auto'
            ? 'Send application emails now from your Gmail? (auto mode — eligible emails are SENT)'
            : 'Create Gmail drafts now? (draft mode — nothing is sent until you approve each one)';
        if (!window.confirm(text)) return;
        const result = await call('run', 'POST', '/outreach/run');
        if (result.ok) {
            const s = result.body.summary;
            setMessage({ ok: `Done: ${s.sent} sent, ${s.drafted} drafted, ${s.followUps} follow-ups, ${s.noContact} need manual apply.` });
        }
    };

    const sendDraft = async item => {
        if (!window.confirm(`Send this email to ${item.toEmail} now?`)) return;
        const result = await call(item._id, 'POST', `/outreach/${item._id}/send`);
        if (result.ok) setMessage({ ok: `Sent to ${item.toEmail}.` });
    };

    const cancel = async item => {
        const result = await call(item._id, 'POST', `/outreach/${item._id}/cancel`);
        if (result.ok) setMessage({ ok: result.body.note || 'Cancelled.' });
    };

    const ready = readiness.data;

    return (
        <section>
            <h1>HR outreach</h1>

            {readiness.loading && !ready && <Loading />}
            {readiness.error && <ErrorBox message={readiness.error} onRetry={readiness.reload} />}

            {ready && (
                <div className="two-col">
                    <div className="card">
                        <h2>{ready.ready ? 'Ready to email HR' : 'Before emails can go out'}</h2>
                        {ready.ready ? (
                            <p className="small">Everything is set up.</p>
                        ) : (
                            <ul className="reasons">{ready.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
                        )}
                        {ready.gmail.configured && (
                            // Always shown: a saved Google login can expire (weekly in Testing mode) while still looking "connected".
                            <a className={`btn ${!ready.gmail.connected || ready.gmail.missingScopes.length > 0 ? 'primary' : ''}`} href="/api/auth/google/start">{ready.gmail.connected ? 'Reconnect Gmail' : 'Connect Gmail'}</a>
                        )}
                        {!ready.gmail.configured && <p className="small muted">Gmail needs Google OAuth settings in .env first (see setup notes).</p>}
                        {!ready.problems.some(problem => /profile|CV|name|phone/i.test(problem)) ? null : <p className="small"><Link to="/profile">Open Candidate Profile →</Link></p>}
                    </div>

                    <div className="card">
                        <h2>Settings</h2>
                        <div className="status-row"><span>Mode</span><span className={`pill ${ready.settings.mode === 'auto' ? 'warn' : 'neutral'}`}>{ready.settings.mode === 'auto' ? 'auto-send' : 'drafts only'}</span></div>
                        <div className="status-row"><span>Daily limit</span><span className="pill neutral">{ready.settings.dailyCap} emails</span></div>
                        <div className="status-row"><span>Send window</span><span className="pill neutral">{ready.settings.sendWindow} IST</span></div>
                        <div className="status-row"><span>Gmail label</span><span className="pill neutral">{ready.settings.label}</span></div>
                        <div className="status-row"><span>Who qualifies</span><span className="pill neutral">{ready.settings.recommendations}, score ≥ {ready.settings.minScore}</span></div>
                        <div className="status-row"><span>Follow-up</span><span className="pill neutral">after {ready.settings.followUpDays} days, once</span></div>
                        <div className="status-row"><span>Email verifier</span><span className="pill neutral">{ready.settings.verifier}</span></div>
                    </div>
                </div>
            )}

            <PostApply onChanged={() => { log.reload(); readiness.reload(); }} />

            <div className="card filter-row">
                <button type="button" className="btn" disabled={Boolean(busy)} onClick={runPreview}>{busy === 'preview' ? 'Checking…' : 'Preview (sends nothing)'}</button>
                <button type="button" className="btn primary" disabled={Boolean(busy) || !ready?.ready} onClick={runNow}>{busy === 'run' ? 'Working…' : 'Run outreach now'}</button>
                <button type="button" className="btn" disabled={Boolean(busy) || !ready?.gmail.connected} onClick={() => call('sync', 'POST', '/outreach/sync')}>{busy === 'sync' ? 'Checking Gmail…' : 'Check Gmail for replies'}</button>
            </div>

            {message?.ok && <div className="card notice good" role="status">{message.ok}</div>}
            {message?.error && <ErrorBox message={message.error} />}

            {preview && (
                <div className="card">
                    <h2>Preview — what would happen now</h2>
                    {preview.problems.length > 0 && <ul className="reasons">{preview.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>}
                    {!preview.plan.length ? <p className="muted small">No qualifying jobs right now.</p> : (
                        <table className="data-table">
                            <thead><tr><th>Action</th><th>Job</th><th>To</th><th>Notes</th></tr></thead>
                            <tbody>
                                {preview.plan.map((item, index) => (
                                    <tr key={index}>
                                        <td>{ACTION_TEXT[item.action] || item.action}{item.kind === 'follow_up' ? ' (follow-up)' : ''}</td>
                                        <td>{item.title}<div className="muted small">{item.company}</div></td>
                                        <td className="small">{item.to || '—'}{item.contactSource && <div className="muted">{item.contactSource}</div>}</td>
                                        <td className="small">{item.reason || item.subject || ''}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            )}

            <div className="card">
                <h2>Email log</h2>
                {log.loading && !log.data && <Loading />}
                {log.error && <ErrorBox message={log.error} onRetry={log.reload} />}
                {log.data && !log.data.items.length && <Empty title="No emails yet">Run outreach once setup is complete.</Empty>}
                {log.data?.items.length > 0 && (
                    <table className="data-table">
                        <thead><tr><th>Status</th><th>Job</th><th>To</th><th>When</th><th className="num">Actions</th></tr></thead>
                        <tbody>
                            {log.data.items.map(item => (
                                <tr key={item._id}>
                                    <td><StatusBadge status={item.status} />{item.type === 'follow_up' && <div className="muted small">follow-up</div>}</td>
                                    <td>
                                        {item.job ? <Link to={`/jobs/${item.job._id}`}>{item.job.title}</Link> : '—'}
                                        <div className="muted small">{item.companyName}</div>
                                        {item.reply?.classification && <div className="small">Reply: {item.reply.classification}</div>}
                                        {item.error && <div className="small rule">{item.error}</div>}
                                    </td>
                                    <td className="small">{item.toEmail}<div className="muted">{item.contactSource}</div></td>
                                    <td className="small">{relativeDate(item.sentAt || item.createdAt)}</td>
                                    <td className="num">
                                        {item.status === 'drafted' && (
                                            <>
                                                <button type="button" className="btn small primary" disabled={Boolean(busy)} onClick={() => sendDraft(item)}>Approve &amp; send</button>{' '}
                                                <button type="button" className="btn small" disabled={Boolean(busy)} onClick={() => cancel(item)}>Cancel</button>
                                            </>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </section>
    );
}
