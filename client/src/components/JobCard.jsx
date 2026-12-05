import { Link } from 'react-router-dom';
import { RecommendationBadge, ScoreMeter, SkillChips } from './ui.jsx';
import { experienceText, locationText, relativeDate } from '../utils/format.js';

export default function JobCard({ job }) {
    const analysis = job.analysis || {};
    const matched = (analysis.matchedMandatorySkills || []).slice(0, 5);
    const missing = (analysis.missingMandatorySkills || []).slice(0, 4);
    // Legacy records can carry a score from the old matcher; don't show it until analyzed.
    const scored = Boolean(job.recommendation && job.recommendation !== 'Pending' && job.analysis?.roleCategory);

    return (
        <article className="card job-card">
            <div className="job-card-head">
                <div>
                    <h3><Link to={`/jobs/${job._id}`}>{job.title}</Link></h3>
                    <div className="muted small">
                        {job.company} · {locationText(job)}
                    </div>
                </div>
                <RecommendationBadge value={job.recommendation} />
            </div>

            <div className="job-facts">
                <span title="Required experience">{experienceText(job.requiredExperience)}</span>
                {analysis.roleCategory && <span>{analysis.roleCategory}</span>}
                <span>Posted {relativeDate(job.postedAt || job.firstSeenAt)}</span>
                <span className="muted">{job.source}</span>
            </div>

            {scored ? (
                <>
                    <ScoreMeter score={job.matchScore} />

                    {analysis.hardRuleTriggered && <p className="small rule"><span aria-hidden="true">⚑ </span>{analysis.hardRuleTriggered}</p>}

                    <div className="skill-rows">
                        <div><span className="skill-row-label">Top matching</span><SkillChips items={matched} tone="good" empty="No required skills detected" /></div>
                        <div><span className="skill-row-label">Missing</span><SkillChips items={missing} tone="bad" empty="Nothing required is missing" /></div>
                    </div>
                </>
            ) : (
                <p className="muted small">Not scored yet. Use “Score now” on the dashboard.</p>
            )}

            <div className="job-card-actions">
                <Link className="btn" to={`/jobs/${job._id}`}>Details</Link>
                <a className="btn primary" href={job.jobUrl} target="_blank" rel="noopener noreferrer">Apply ↗</a>
            </div>
        </article>
    );
}
