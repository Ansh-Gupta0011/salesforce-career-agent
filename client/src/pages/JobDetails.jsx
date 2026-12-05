import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiSend } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { ErrorBox, Loading, RecommendationBadge, ScoreMeter, SkillChips } from '../components/ui.jsx';
import { experienceText, locationText, relativeDate } from '../utils/format.js';

const BREAKDOWN = [
    ['skills', 'Technical skills', 40],
    ['title', 'Role & title', 25],
    ['experience', 'Experience', 20],
    ['location', 'Location & work mode', 15]
];

const AGREEMENT_TEXT = {
    agree: 'AI and rules agree',
    llm_higher: 'AI found a higher requirement (used)',
    llm_lower: 'AI suggested a lower requirement (ignored)',
    llm_only: 'Found by AI with a verified quote',
    det_only: 'Found by rules only',
    llm_unverified: 'AI claim rejected (quote not in posting)'
};

function HrContactCard({ job, contacts, application, onChanged }) {
    const [email, setEmail] = useState('');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState(null);

    const usable = (contacts || []).filter(contact => !contact.doNotContact);
    const applied = application && !['New', 'Shortlisted'].includes(application.status);

    const addContact = async event => {
        event.preventDefault();
        setBusy(true);
        const result = await apiSend('POST', `/jobs/${job._id}/contact`, { email, name });
        setBusy(false);
        setMessage(result.ok ? { ok: `Saved ${email}.` } : { error: result.body.message });
        if (result.ok) { setEmail(''); setName(''); onChanged(); }
    };

    const draft = async () => {
        setBusy(true);
        setMessage(null);
        const result = await apiSend('POST', `/outreach/job/${job._id}/draft`, undefined, { timeout: 60000 });
        setBusy(false);
        setMessage(result.ok ? { ok: result.body.message } : { error: result.body.message || 'Could not create the draft' });
        onChanged();
    };

    return (
        <div className="card" id="hr">
            <h2>HR contact</h2>
            {usable.length ? (
                <ul className="reasons">
                    {usable.map(contact => (
                        <li key={contact.email}>{contact.name ? `${contact.name} — ` : ''}{contact.email} <span className="muted small">({contact.source.replace('_', ' ')})</span></li>
                    ))}
                </ul>
            ) : (
                <p className="muted small">No HR email known for this job. If you have one (LinkedIn post, WhatsApp group, recruiter message), add it here.</p>
            )}

            {message?.ok && <div className="notice good small" role="status">{message.ok}</div>}
            {message?.error && <div className="notice small rule" role="alert">{message.error}</div>}

            <form className="filter-row" onSubmit={addContact}>
                <label>HR email<input type="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="hr@company.com" /></label>
                <label>Name (optional)<input value={name} onChange={event => setName(event.target.value)} /></label>
                <button type="submit" className="btn align-end" disabled={busy || !email}>Add HR email</button>
            </form>

            {usable.length > 0 && (
                <div className="filter-row">
                    <button type="button" className="btn primary" disabled={busy || applied} onClick={draft}>
                        {busy ? 'Working…' : 'Draft application email in Gmail'}
                    </button>
                    <span className="muted small">
                        {applied ? 'Already applied — see the Application Tracker.' : 'Creates a draft with your CV and the “Apply in Companies” label. Nothing is sent until you approve it.'}
                        {' '}<Link to="/outreach">HR Outreach →</Link>
                    </span>
                </div>
            )}
        </div>
    );
}

export default function JobDetails() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { data, error, loading, reload } = useApi(`/jobs/${id}`);

    if (loading && !data) return <Loading />;
    if (error) return <ErrorBox message={error} onRetry={reload} />;

    const { job } = data;
    const analysis = job.analysis || {};
    const experience = job.requiredExperience || {};
    const skills = job.skills || {};
    const statements = (experience.otherRequirements || []).filter(item => item.evidence);

    return (
        <section className="details">
            <button type="button" className="link-btn small" onClick={() => navigate(-1)}>← Back</button>

            <div className="card details-head">
                <div>
                    <h1>{job.title}</h1>
                    <p className="muted">
                        {job.company} · {locationText(job)}
                        {' · '}Posted {relativeDate(job.postedAt || job.firstSeenAt)} · {job.source}
                    </p>
                    {!job.isActive && <p className="rule small"><span aria-hidden="true">⚑ </span>This posting is closed ({job.closedReason || 'unknown reason'}).</p>}
                </div>
                <div className="details-actions">
                    <RecommendationBadge value={job.recommendation} />
                    <a className="btn primary" href={job.jobUrl} target="_blank" rel="noopener noreferrer">Apply on site ↗</a>
                </div>
            </div>

            {analysis.explanation && (
                <div className="card">
                    <h2>Why this recommendation</h2>
                    <p>{analysis.explanation}</p>
                    {analysis.hardRuleTriggered && <p className="rule"><span aria-hidden="true">⚑ </span>Hard rule: {analysis.hardRuleTriggered}</p>}
                    {analysis.redFlags?.length > 0 && (
                        <p className="rule"><span aria-hidden="true">⚠ </span>Red flags in the posting: {analysis.redFlags.join('; ')}</p>
                    )}
                    <ul className="reasons">{(analysis.reasons || []).map(reason => <li key={reason}>{reason}</li>)}</ul>
                </div>
            )}

            <HrContactCard job={job} contacts={data.contacts} application={data.application} onChanged={reload} />

            <div className="two-col">
                <div className="card">
                    <h2>Score {job.matchScore}/100</h2>
                    {BREAKDOWN.map(([key, label, max]) => {
                        const value = analysis.breakdown?.[key] ?? 0;
                        return (
                            <div key={key} className="breakdown-row">
                                <div className="breakdown-label"><span>{label}</span><span className="muted small">{value}/{max}</span></div>
                                <ScoreMeter score={(value / max) * 100} label={label} showValue={false} />
                            </div>
                        );
                    })}
                    <p className="muted small">
                        {analysis.roleCategory} · {analysis.seniority}
                        {analysis.analyzedAt && ` · analyzed ${relativeDate(analysis.analyzedAt)}`}
                        {analysis.llmUsed ? ' · AI-assisted' : ' · rules only'}
                    </p>
                </div>

                <div className="card">
                    <h2>Experience: {experienceText(experience)}</h2>
                    <p className="small">
                        Confidence: <strong>{experience.confidence || 'Unverified'}</strong>
                        {analysis.experienceBand && <> · band: <strong>{analysis.experienceBand}</strong></>}
                        {analysis.llm?.experienceAgreement && <> · {AGREEMENT_TEXT[analysis.llm.experienceAgreement]}</>}
                    </p>
                    {statements.length ? (
                        <ul className="evidence">
                            {statements.map((item, index) => (
                                <li key={index}>
                                    <span className={`chip ${item.required ? 'neutral' : 'info'}`}>
                                        {item.minYears}{item.maxYears ? `–${item.maxYears}` : '+'} yrs · {item.kind} · {item.required ? 'required' : 'preferred'}
                                    </span>
                                    <q>{item.evidence}</q>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="muted small">{experience.evidence || 'No experience statements found.'}</p>
                    )}
                </div>
            </div>

            <div className="card">
                <h2>Skills</h2>
                <div className="skill-grid">
                    <div><h3>You have (required)</h3><SkillChips items={analysis.matchedMandatorySkills} tone="good" /></div>
                    <div><h3>Missing (required)</h3><SkillChips items={analysis.missingMandatorySkills} tone="bad" empty="Nothing required is missing" /></div>
                    <div><h3>You have (preferred)</h3><SkillChips items={analysis.matchedPreferredSkills} tone="good" /></div>
                    <div><h3>Missing (preferred)</h3><SkillChips items={analysis.missingPreferredSkills} tone="bad" /></div>
                    <div><h3>Also mentioned</h3><SkillChips items={skills.mentioned} /></div>
                </div>
            </div>

            {analysis.llm?.notes?.length > 0 && (
                <div className="card">
                    <h2>AI cross-check</h2>
                    <ul className="reasons">{analysis.llm.notes.map(note => <li key={note}>{note}</li>)}</ul>
                </div>
            )}

            <div className="card">
                <h2>Job description</h2>
                {!job.descriptionComplete && <p className="muted small">Only a snippet is available from this source; open the posting for the full text.</p>}
                {job.contactEmails?.length > 0 && <p className="small">Contact in posting: {job.contactEmails.join(', ')}</p>}
                <div className="description">{job.description || 'No description.'}</div>
            </div>
        </section>
    );
}
