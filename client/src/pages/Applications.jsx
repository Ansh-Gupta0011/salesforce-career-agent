import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiSend } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { Empty, ErrorBox, Loading } from '../components/ui.jsx';
import { relativeDate } from '../utils/format.js';

const STATUSES = ['New', 'Shortlisted', 'Applied', 'Interview Scheduled', 'On Hold', 'Selected', 'Rejected'];
const STATUS_TONE = {
    New: ['neutral', '•'], Shortlisted: ['info', '☆'], Applied: ['info', '↗'], 'Interview Scheduled': ['warn', '◷'],
    'On Hold': ['neutral', '‖'], Selected: ['good', '✓'], Rejected: ['bad', '✕']
};

function StatusBadge({ status }) {
    const [tone, icon] = STATUS_TONE[status] || STATUS_TONE.New;
    return <span className={`badge ${tone}`}><span aria-hidden="true">{icon}</span>{status}</span>;
}

const formatDateTime = value => value
    ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '—';
const formatDate = value => value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

// <input type="date"/"datetime-local"> work in local time; convert carefully.
const toDateInput = value => (value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '');
const fromDateInput = value => (value ? new Date(`${value}T10:00:00`).toISOString() : null);

function Detail({ id, onChanged, onClose }) {
    const { data, error, loading, reload } = useApi(`/applications/${id}`);
    const [form, setForm] = useState(null);
    const [interview, setInterview] = useState({ round: '', when: '', mode: 'Video' });
    const [message, setMessage] = useState(null);

    useEffect(() => {
        if (!data?.application) return;
        const app = data.application;
        setForm({
            status: app.status,
            nextFollowUpAt: toDateInput(app.nextFollowUpAt),
            notes: app.notes || '',
            recruiter: { name: app.recruiter?.name || '', email: app.recruiter?.email || '', phone: app.recruiter?.phone || '' }
        });
    }, [data]);

    if (loading && !data) return <Loading />;
    if (error) return <ErrorBox message={error} onRetry={reload} />;
    if (!form) return null;

    const app = data.application;
    const done = (result, text) => {
        setMessage(result.ok ? { ok: text } : { error: result.body.message || 'Request failed' });
        if (result.ok) { reload(); onChanged(); }
    };

    const save = async event => {
        event.preventDefault();
        done(await apiSend('PATCH', `/applications/${id}`, {
            status: form.status,
            nextFollowUpAt: fromDateInput(form.nextFollowUpAt),
            notes: form.notes,
            recruiter: form.recruiter
        }), 'Saved.');
    };

    const addInterview = async event => {
        event.preventDefault();
        if (!interview.round || !interview.when) return;
        done(await apiSend('POST', `/applications/${id}/interviews`, {
            round: interview.round, mode: interview.mode, scheduledAt: new Date(interview.when).toISOString()
        }), 'Interview added.');
        setInterview({ round: '', when: '', mode: 'Video' });
    };

    const setOutcome = async (item, outcome) => done(await apiSend('PATCH', `/applications/${id}/interviews/${item._id}`, { outcome }), `Marked ${outcome}.`);
    const removeInterview = async item => {
        if (!window.confirm(`Remove "${item.round}"?`)) return;
        done(await apiSend('DELETE', `/applications/${id}/interviews/${item._id}`), 'Interview removed.');
    };

    return (
        <div className="card detail-panel">
            <div className="card-head">
                <div>
                    <h2>{app.job ? <Link to={`/jobs/${app.job._id}`}>{app.job.title}</Link> : 'Job removed'}</h2>
                    <div className="muted small">{app.job?.company} · {app.channel || 'channel not set'} · applied {formatDate(app.appliedAt)}</div>
                </div>
                <button type="button" className="btn small" onClick={onClose}>Close</button>
            </div>

            {message?.ok && <div className="notice good small" role="status">{message.ok}</div>}
            {message?.error && <ErrorBox message={message.error} />}

            <form className="form" onSubmit={save}>
                <div className="form-grid">
                    <label>Status
                        <select value={form.status} onChange={event => setForm({ ...form, status: event.target.value })}>
                            {STATUSES.map(status => <option key={status}>{status}</option>)}
                        </select>
                    </label>
                    <label>Follow-up reminder
                        <input type="date" value={form.nextFollowUpAt} onChange={event => setForm({ ...form, nextFollowUpAt: event.target.value })} />
                    </label>
                    <label>Recruiter name<input value={form.recruiter.name} onChange={event => setForm({ ...form, recruiter: { ...form.recruiter, name: event.target.value } })} /></label>
                    <label>Recruiter email<input type="email" value={form.recruiter.email} onChange={event => setForm({ ...form, recruiter: { ...form.recruiter, email: event.target.value } })} /></label>
                    <label>Recruiter phone<input value={form.recruiter.phone} onChange={event => setForm({ ...form, recruiter: { ...form.recruiter, phone: event.target.value } })} /></label>
                    <label className="wide">Notes<textarea rows={4} value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} /></label>
                </div>
                <button type="submit" className="btn primary">Save</button>
            </form>

            <h3 className="section-title">Interviews</h3>
            {!app.interviews.length && <p className="muted small">No interviews yet.</p>}
            {app.interviews.length > 0 && (
                <table className="data-table">
                    <thead><tr><th>Round</th><th>When</th><th>Mode</th><th>Outcome</th><th className="num">Actions</th></tr></thead>
                    <tbody>
                        {app.interviews.map(item => (
                            <tr key={item._id}>
                                <td>{item.round}</td>
                                <td>{formatDateTime(item.scheduledAt)}</td>
                                <td>{item.mode}</td>
                                <td>
                                    <select aria-label={`${item.round} outcome`} value={item.outcome} onChange={event => setOutcome(item, event.target.value)}>
                                        {['Pending', 'Passed', 'Failed', 'Cancelled'].map(outcome => <option key={outcome}>{outcome}</option>)}
                                    </select>
                                </td>
                                <td className="num"><button type="button" className="btn small" onClick={() => removeInterview(item)}>Remove</button></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            <form className="filter-row" onSubmit={addInterview}>
                <label>Round<input value={interview.round} placeholder="e.g. Technical round 1" onChange={event => setInterview({ ...interview, round: event.target.value })} /></label>
                <label>Date &amp; time<input type="datetime-local" value={interview.when} onChange={event => setInterview({ ...interview, when: event.target.value })} /></label>
                <label>Mode
                    <select value={interview.mode} onChange={event => setInterview({ ...interview, mode: event.target.value })}>
                        {['Video', 'Phone', 'Onsite', 'Other'].map(mode => <option key={mode}>{mode}</option>)}
                    </select>
                </label>
                <button type="submit" className="btn align-end" disabled={!interview.round || !interview.when}>Add interview</button>
            </form>

            {data.emails.length > 0 && (
                <>
                    <h3 className="section-title">HR emails</h3>
                    <ul className="timeline">
                        {data.emails.map(email => (
                            <li key={email._id}>
                                <strong>{email.type === 'follow_up' ? 'Follow-up' : 'Application'}</strong> to {email.toEmail} · {email.status}
                                {' · '}{relativeDate(email.sentAt || email.createdAt)}
                                {email.reply?.classification && <> · reply: {email.reply.classification}</>}
                            </li>
                        ))}
                    </ul>
                </>
            )}

            <h3 className="section-title">Timeline</h3>
            <ul className="timeline">
                {[...app.statusHistory].reverse().map((event, index) => (
                    <li key={index}>
                        <StatusBadge status={event.status} /> <span className="muted small">{formatDateTime(event.at)} · {event.source === 'agent' ? 'by the agent' : 'by you'}</span>
                        {event.note && <div className="small">{event.note}</div>}
                    </li>
                ))}
            </ul>
        </div>
    );
}

export default function Applications() {
    const [params, setParams] = useSearchParams();
    const status = params.get('status') || '';
    const selected = params.get('id');
    const list = useApi(`/applications${status ? `?status=${encodeURIComponent(status)}` : ''}`);
    const reminders = useApi('/applications/reminders');

    const setParam = (key, value) => {
        const next = new URLSearchParams(params);
        if (value) next.set(key, value); else next.delete(key);
        setParams(next);
    };

    const refresh = () => {
        list.reload();
        reminders.reload();
    };

    const counts = list.data?.counts || {};
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const r = reminders.data;

    return (
        <section>
            <h1>Application tracker</h1>

            {r && r.total > 0 && (
                <div className="card">
                    <h2>Needs attention</h2>
                    <ul className="reasons">
                        {r.interviews.map(item => (
                            <li key={item._id}><strong>Interview</strong> {formatDateTime(item.scheduledAt)}: {item.round} — {item.job?.title} at {item.job?.company}{' '}
                                <button type="button" className="link-btn small" onClick={() => setParam('id', item.applicationId)}>Open</button></li>
                        ))}
                        {r.followUps.map(item => (
                            <li key={item.applicationId}><strong>Follow up</strong> ({formatDate(item.nextFollowUpAt)}): {item.job?.title} at {item.job?.company}{item.recruiterEmail ? ` — ${item.recruiterEmail}` : ''}{' '}
                                <button type="button" className="link-btn small" onClick={() => setParam('id', item.applicationId)}>Open</button></li>
                        ))}
                        {r.stale.map(item => (
                            <li key={item.applicationId}><strong>No news for 2+ weeks</strong>: {item.job?.title} at {item.job?.company}{' '}
                                <button type="button" className="link-btn small" onClick={() => setParam('id', item.applicationId)}>Open</button></li>
                        ))}
                    </ul>
                </div>
            )}

            <div className="segmented status-tabs" role="tablist" aria-label="Filter by status">
                <button type="button" role="tab" aria-selected={!status} className={!status ? 'on' : ''} onClick={() => setParam('status', '')}>All ({total})</button>
                {STATUSES.map(name => (
                    <button key={name} type="button" role="tab" aria-selected={status === name} className={status === name ? 'on' : ''} onClick={() => setParam('status', name)}>
                        {name} ({counts[name] || 0})
                    </button>
                ))}
            </div>

            {selected && <Detail key={selected} id={selected} onChanged={refresh} onClose={() => setParam('id', '')} />}

            {list.loading && !list.data && <Loading />}
            {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
            {list.data && !list.data.items.length && (
                <Empty title={status ? `No applications marked “${status}”` : 'No applications yet'}>
                    Applications appear here when you mark a job as applied, the extension marks one, or the agent emails HR.
                </Empty>
            )}

            {list.data?.items.length > 0 && (
                <div className="card">
                    <table className="data-table">
                        <thead><tr><th>Job</th><th>Status</th><th>Applied</th><th>Next step</th><th className="num"></th></tr></thead>
                        <tbody>
                            {list.data.items.map(item => (
                                <tr key={item._id} className={selected === item._id ? 'row-selected' : ''}>
                                    <td>{item.job?.title || 'Job removed'}<div className="muted small">{item.job?.company} · {item.channel || '—'}</div></td>
                                    <td><StatusBadge status={item.status} /></td>
                                    <td className="small">{formatDate(item.appliedAt)}</td>
                                    <td className="small">
                                        {item.nextInterviewAt ? `Interview ${formatDateTime(item.nextInterviewAt)}`
                                            : item.nextFollowUpAt ? `Follow up ${formatDate(item.nextFollowUpAt)}` : '—'}
                                    </td>
                                    <td className="num"><button type="button" className="btn small" onClick={() => setParam('id', item._id)}>Open</button></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
