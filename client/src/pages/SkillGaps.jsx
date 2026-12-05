import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi.js';
import HBarChart from '../components/HBarChart.jsx';
import { Empty, ErrorBox, Loading, StatTile } from '../components/ui.jsx';

/*
 * Career Improvement Agent: what to learn next, ranked by real impact on
 * the jobs the agent has found (re-scored as if you had each skill).
 */
export default function SkillGaps() {
    const { data, error, loading, reload } = useApi('/career/skill-gaps');

    if (loading && !data) return <Loading text="Analysing your jobs…" />;
    if (error) return <ErrorBox message={error} onRetry={reload} />;

    const experience = data.experience;
    const reachableShare = experience.total ? Math.round((experience.reachable / experience.total) * 100) : 0;

    return (
        <section>
            <h1>Skill gap analysis</h1>
            <p className="muted">Based on the Salesforce development and technical-consulting jobs the agent has found and scored. Architect, manager and customer-success roles are left out.</p>

            <div className="grid stats-grid">
                <StatTile label="Relevant jobs analysed" value={data.relevantJobs} />
                <StatTile label="Within your experience range" value={`${reachableShare}%`} hint={`${experience.reachable} of ${experience.total} need ≤ 5 years`} />
                <StatTile label="Skills to consider" value={data.skills.length} />
            </div>

            {!data.enoughData && <Empty title="Not enough jobs yet">{data.message}</Empty>}

            {data.enoughData && data.skills.length === 0 && (
                <Empty title="No recurring gaps">The relevant jobs found so far don’t ask for skills missing from your profile.</Empty>
            )}

            {data.skills.length > 0 && (
                <>
                    <HBarChart
                        title="Share of relevant jobs asking for each skill you don’t list"
                        unit="%"
                        maxValue={100}
                        columns={['Skill', 'Share of jobs']}
                        rows={data.skills.slice(0, 10).map(skill => ({
                            label: skill.skill,
                            value: skill.share,
                            tooltip: `Required in ${skill.requiredIn}, preferred in ${skill.preferredIn} job(s)`
                        }))}
                    />

                    <div className="card">
                        <h2>What to learn next (ranked by impact)</h2>
                        <p className="muted small">“Better matches” re-scores every relevant job as if your profile listed the skill and counts recommendations that would improve. If you already have a skill, add it to your profile instead of learning it.</p>
                        <table className="data-table">
                            <thead>
                                <tr><th>Skill</th><th className="num">Required in</th><th className="num">Preferred in</th><th className="num">Better matches</th><th className="num">Avg score</th><th>Next step</th></tr>
                            </thead>
                            <tbody>
                                {data.skills.map(skill => (
                                    <tr key={skill.skill}>
                                        <td>{skill.skill}<div className="muted small">{skill.category} · e.g. {skill.examples.map(example => example.title).slice(0, 2).join('; ')}</div></td>
                                        <td className="num">{skill.requiredIn}</td>
                                        <td className="num">{skill.preferredIn}</td>
                                        <td className="num">{skill.upgrades || '—'}</td>
                                        <td className="num">+{skill.avgScoreGain}</td>
                                        <td className="small nowrap">
                                            <a href={skill.learnUrl} target="_blank" rel="noopener noreferrer">Learn on Trailhead ↗</a>
                                            <div><Link to="/profile">I already have it</Link></div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}

            <HBarChart
                title="Experience these jobs ask for"
                unit=""
                columns={['Required experience', 'Jobs']}
                labelWidth={150}
                rows={Object.entries(experience.buckets).map(([label, value]) => ({ label, value, tooltip: `${value} job(s)` }))}
            />
        </section>
    );
}
