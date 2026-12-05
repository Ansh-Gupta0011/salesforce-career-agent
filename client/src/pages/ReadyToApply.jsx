import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiSend } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { Empty, ErrorBox, Loading, RecommendationBadge, ScoreMeter, SkillChips } from '../components/ui.jsx';
import { experienceText, locationText, relativeDate } from '../utils/format.js';

/*
 * Good jobs the agent can't (or won't) email: no verified HR address, or
 * a portal application (LinkedIn / Naukri / Indeed). The user applies on the
 * site, then clicks "Mark applied" so the tracker stays accurate.
 */
export default function ReadyToApply() {
    const { data, error, loading, reload } = useApi('/outreach/ready');
    const [message, setMessage] = useState(null);

    const act = async (job, kind) => {
        const result = kind === 'applied'
            ? await apiSend('POST', '/applications', { jobId: job._id, status: 'Applied', channel: 'Portal' })
            : await apiSend('POST', '/applications/dismiss', { jobId: job._id });
        setMessage(result.ok
            ? { ok: kind === 'applied' ? `Marked “${job.title}” as applied.` : `Hid “${job.title}”.` }
            : { error: result.body.message || 'Request failed' });
        if (result.ok) reload();
    };

    return (
        <section>
            <h1>Ready to apply</h1>
            <p className="muted">
                Good matches without an HR email the agent can use. Apply on the job site (about 30 seconds each), then mark it applied.
            </p>

            {message?.ok && <div className="card notice good" role="status">{message.ok}</div>}
            {message?.error && <ErrorBox message={message.error} />}
            {loading && !data && <Loading />}
            {error && <ErrorBox message={error} onRetry={reload} />}
            {data && !data.jobs.length && <Empty title="Nothing waiting">New matches appear here after discovery and scoring.</Empty>}

            <div className="job-grid">
                {data?.jobs.map(job => (
                    <article key={job._id} className="card job-card">
                        <div className="job-card-head">
                            <div>
                                <h3><Link to={`/jobs/${job._id}`}>{job.title}</Link></h3>
                                <div className="muted small">{job.company} · {locationText(job)}</div>
                            </div>
                            <RecommendationBadge value={job.recommendation} />
                        </div>
                        <div className="job-facts">
                            <span>{experienceText(job.requiredExperience)}</span>
                            <span>Posted {relativeDate(job.postedAt || job.firstSeenAt)}</span>
                            <span className="muted">{job.source}</span>
                        </div>
                        <ScoreMeter score={job.matchScore} />
                        <div className="skill-rows">
                            <div><span className="skill-row-label">Missing</span><SkillChips items={(job.analysis?.missingMandatorySkills || []).slice(0, 4)} tone="bad" empty="Nothing required is missing" /></div>
                        </div>
                        <p className="small muted">
                            {job.contactResolution?.status === 'none'
                                ? `No HR email found (checked ${relativeDate(job.contactResolution.checkedAt)}).`
                                : 'Not checked for an HR email yet.'}
                        </p>
                        <div className="job-card-actions">
                            <a className="btn primary" href={job.jobUrl} target="_blank" rel="noopener noreferrer">Apply on site ↗</a>
                            <button type="button" className="btn" onClick={() => act(job, 'applied')}>Mark applied</button>
                            <Link className="btn" to={`/jobs/${job._id}#hr`}>Add HR email</Link>
                            <button type="button" className="btn" onClick={() => act(job, 'dismiss')}>Not interested</button>
                        </div>
                    </article>
                ))}
            </div>
        </section>
    );
}
