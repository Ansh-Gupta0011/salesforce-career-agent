import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiSend } from '../api/client.js';
import { RecommendationBadge } from './ui.jsx';

/*
 * Apply from a hiring post: paste the link + post text -> check what was found
 * -> Gmail draft (CV attached, labelled) -> optional "Send now" after confirming.
 */
export default function PostApply({ onChanged }) {
    const [input, setInput] = useState({ url: '', text: '' });
    const [preview, setPreview] = useState(null);
    const [form, setForm] = useState(null);
    const [result, setResult] = useState(null);
    const [busy, setBusy] = useState(null);
    const [error, setError] = useState(null);

    const reset = () => {
        setInput({ url: '', text: '' });
        setPreview(null);
        setForm(null);
        setResult(null);
        setError(null);
    };

    const check = async event => {
        event.preventDefault();
        setBusy('preview');
        setError(null);
        setResult(null);
        const response = await apiSend('POST', '/posts/preview', input, { timeout: 30000 });
        setBusy(null);
        if (!response.ok) return setError(response.body.message);
        const found = response.body.preview;
        setPreview(found);
        setForm({ title: found.title, company: found.company === 'Unknown company' ? '' : found.company, location: found.location, email: found.email, recruiterName: '' });
    };

    const draft = async () => {
        setBusy('draft');
        setError(null);
        const payload = { ...input, ...Object.fromEntries(Object.entries(form).filter(([, value]) => value)) };
        const response = await apiSend('POST', '/posts/draft', payload, { timeout: 60000 });
        setBusy(null);
        if (!response.ok) return setError(response.body.message || response.body.result?.message || 'Could not create the draft');
        setResult(response.body.result);
        onChanged?.();
    };

    const sendNow = async () => {
        if (!window.confirm(`Send this email to ${result.to} now from your Gmail?`)) return;
        setBusy('send');
        const response = await apiSend('POST', `/outreach/${result.outreachId}/send`);
        setBusy(null);
        if (!response.ok) return setError(response.body.message || 'Sending failed');
        setResult({ ...result, status: 'sent', message: `Sent to ${result.to}. It's in your Gmail Sent folder with the "Apply in Companies" label.` });
        onChanged?.();
    };

    return (
        <div className="card">
            <h2>Apply from a hiring post</h2>
            <p className="muted small">
                Paste a hiring post (LinkedIn or anywhere). The agent finds the HR email, writes a short personal email from your profile and puts it in Gmail as a draft with your CV. On LinkedIn, the Chrome extension’s <strong>Email HR from this post</strong> does the same in one click.
            </p>

            <form className="form" onSubmit={check}>
                <div className="form-grid">
                    <label className="wide">Post link<input type="url" value={input.url} onChange={event => setInput({ ...input, url: event.target.value })} placeholder="https://www.linkedin.com/posts/…" /></label>
                    <label className="wide">Post text (copy the post and paste it here; needed for LinkedIn)
                        <textarea rows={6} value={input.text} onChange={event => setInput({ ...input, text: event.target.value })} placeholder="We're hiring a Salesforce Developer… share your CV at hr@company.com" />
                    </label>
                </div>
                <div className="filter-row">
                    <button type="submit" className="btn" disabled={busy !== null || (!input.url && !input.text.trim())}>{busy === 'preview' ? 'Reading…' : 'Check post'}</button>
                    {(preview || result) && <button type="button" className="btn" onClick={reset}>Start over</button>}
                </div>
            </form>

            {error && <div className="notice small rule" role="alert">{error}</div>}

            {preview && form && !result && (
                <div className="post-preview">
                    <div className="filter-row">
                        <RecommendationBadge value={preview.recommendation} />
                        <span className="small">Score {preview.score} · experience asked: {preview.experience}{preview.matchedSkills.length ? ` · you have: ${preview.matchedSkills.slice(0, 4).join(', ')}` : ''}</span>
                    </div>
                    {preview.warnings.length > 0 && <ul className="reasons">{preview.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}

                    <div className="form-grid">
                        <label>Role<input value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} required /></label>
                        <label>Company<input value={form.company} onChange={event => setForm({ ...form, company: event.target.value })} placeholder="If the post names it" /></label>
                        <label>Send to (HR email)
                            {preview.emails.length > 1 ? (
                                <select value={form.email} onChange={event => setForm({ ...form, email: event.target.value })}>
                                    {preview.emails.map(email => <option key={email}>{email}</option>)}
                                </select>
                            ) : (
                                <input type="email" required value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} placeholder="hr@company.com" />
                            )}
                        </label>
                        <label>HR person’s name (optional, for “Hi …”)<input value={form.recruiterName} onChange={event => setForm({ ...form, recruiterName: event.target.value })} /></label>
                    </div>
                    <button type="button" className="btn primary" disabled={busy !== null || !form.email || !form.title} onClick={draft}>
                        {busy === 'draft' ? 'Creating draft…' : 'Create Gmail draft'}
                    </button>
                </div>
            )}

            {result && (
                <div className="post-preview">
                    <div className={`notice small ${result.status === 'sent' ? 'good' : ''}`} role="status">{result.message}</div>
                    {result.body && (
                        <div className="email-preview">
                            <div className="small"><strong>To:</strong> {result.to}</div>
                            <div className="small"><strong>Subject:</strong> {result.subject}</div>
                            <div className="description">{result.body}</div>
                            <div className="muted small">Attachment: your CV · Label: Apply in Companies</div>
                        </div>
                    )}
                    <div className="filter-row">
                        {result.status === 'drafted' && (
                            <>
                                <a className="btn" href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noopener noreferrer">Open Gmail drafts ↗</a>
                                <button type="button" className="btn primary" disabled={busy !== null} onClick={sendNow}>{busy === 'send' ? 'Sending…' : 'Send now'}</button>
                            </>
                        )}
                        {result.jobId && <Link className="btn" to={`/jobs/${result.jobId}`}>View job</Link>}
                    </div>
                </div>
            )}
        </div>
    );
}
