import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiSend } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import JobCard from '../components/JobCard.jsx';
import RecommendationChart from '../components/RecommendationChart.jsx';
import { Empty, ErrorBox, Loading, StatTile } from '../components/ui.jsx';
import { compactNumber, GOOD_RECOMMENDATIONS, relativeDate } from '../utils/format.js';

function StatusRow({ label, value, tone }) {
    return (
        <div className="status-row">
            <span>{label}</span>
            <span className={`pill ${tone}`}>{value}</span>
        </div>
    );
}

export default function Dashboard() {
    const navigate = useNavigate();
    const stats = useApi('/stats');
    const health = useApi('/health');
    const analysis = useApi('/analysis/status');
    const top = useApi(`/jobs?recommendation=${encodeURIComponent(GOOD_RECOMMENDATIONS.join(','))}&limit=4`);
    const reminders = useApi('/applications/reminders');
    const [rescoring, setRescoring] = useState(null);

    if (stats.loading && !stats.data) return <Loading />;
    if (stats.error) return <ErrorBox message={stats.error} onRetry={stats.reload} />;

    const jobs = stats.data.jobs;
    const apps = stats.data.applications;
    const rec = jobs.byRecommendation;

    const rescore = async () => {
        setRescoring({ busy: true });
        const result = await apiSend('POST', '/analysis/rescore');
        setRescoring(result.ok
            ? { message: `Re-scored ${result.body.analyzed} jobs.` }
            : { error: result.body.message || 'Re-score failed' });
        stats.reload();
        analysis.reload();
        top.reload();
    };

    const stale = analysis.data?.staleJobs ?? 0;
    const lastRun = agent => stats.data.lastRuns.find(run => run.agent === agent);

    return (
        <section>
            <h1>Dashboard</h1>

            {stale > 0 && (
                <div className="card notice" role="status">
                    <span><strong>{stale}</strong> job{stale === 1 ? '' : 's'} need scoring (new jobs or a changed profile).</span>
                    <button type="button" className="btn primary" disabled={rescoring?.busy} onClick={rescore}>
                        {rescoring?.busy ? 'Scoring…' : 'Score now'}
                    </button>
                </div>
            )}
            {reminders.data?.total > 0 && (
                <div className="card notice" role="status">
                    <span>
                        <strong>Needs attention:</strong>{' '}
                        {[
                            reminders.data.interviews.length && `${reminders.data.interviews.length} interview(s) this week`,
                            reminders.data.followUps.length && `${reminders.data.followUps.length} follow-up(s) due`,
                            reminders.data.stale.length && `${reminders.data.stale.length} application(s) with no news for 2+ weeks`
                        ].filter(Boolean).join(' · ')}
                    </span>
                    <Link className="btn" to="/applications">Open tracker</Link>
                </div>
            )}
            {rescoring?.message && <div className="card notice good" role="status">{rescoring.message}</div>}
            {rescoring?.error && <ErrorBox message={rescoring.error} />}

            <div className="grid stats-grid">
                <StatTile label="Active jobs" value={compactNumber(jobs.active)} hint={`${compactNumber(jobs.all)} discovered in total`} />
                <StatTile label="New this week" value={compactNumber(jobs.newThisWeek)} />
                <StatTile label="Strong matches" value={compactNumber(rec['Strong Match'])} />
                <StatTile label="Possible matches" value={compactNumber(rec['Possible Match'])} />
                <StatTile label="Stretch roles" value={compactNumber(rec['Stretch Role'])} />
                <StatTile label="Not suitable" value={compactNumber(rec['Not Suitable'])} />
                <StatTile label="Applications sent" value={compactNumber(apps.Applied)} />
                <StatTile label="Interviews" value={compactNumber(apps['Interview Scheduled'])} />
                <StatTile label="Rejections" value={compactNumber(apps.Rejected)} />
                <StatTile label="Pending responses" value={compactNumber((apps.Applied || 0) + (apps['On Hold'] || 0))} />
            </div>

            <div className="two-col">
                <RecommendationChart
                    counts={rec}
                    onSelect={name => navigate(`/jobs?recommendation=${encodeURIComponent(name)}`)}
                />

                <div className="card">
                    <h2>System status</h2>
                    <StatusRow label="Database" value={health.data?.database || 'unknown'} tone={health.data?.database === 'connected' ? 'good' : 'bad'} />
                    <StatusRow label="AI provider" value={health.data?.llmProvider || '—'} tone="neutral" />
                    <StatusRow label="Outreach mode" value={health.data?.outreachMode || '—'} tone={health.data?.outreachMode === 'auto' ? 'warn' : 'neutral'} />
                    <StatusRow label="Daily scheduler" value={health.data?.schedulerEnabled ? 'on' : 'off'} tone="neutral" />
                    <StatusRow
                        label="Last job discovery"
                        value={lastRun('discovery') ? `${lastRun('discovery').status} · ${relativeDate(lastRun('discovery').startedAt)}` : 'never'}
                        tone={lastRun('discovery')?.status === 'success' ? 'good' : 'neutral'}
                    />
                    <StatusRow
                        label="Last analysis"
                        value={lastRun('analyzer') ? `${lastRun('analyzer').status} · ${relativeDate(lastRun('analyzer').startedAt)}` : 'never'}
                        tone={lastRun('analyzer')?.status === 'success' ? 'good' : 'neutral'}
                    />
                </div>
            </div>

            <div className="section-head">
                <h2>Top recommendations</h2>
                <Link to="/recommended">See all →</Link>
            </div>

            {top.loading && !top.data && <Loading />}
            {top.error && <ErrorBox message={top.error} onRetry={top.reload} />}
            {top.data && !top.data.jobs.length && (
                <Empty title="No recommended jobs yet">
                    Run job discovery and scoring, or widen your profile (locations, skills).
                </Empty>
            )}
            <div className="job-grid">
                {top.data?.jobs.map(job => <JobCard key={job._id} job={job} />)}
            </div>
        </section>
    );
}
