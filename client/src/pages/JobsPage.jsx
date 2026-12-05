import { useSearchParams } from 'react-router-dom';
import { toQuery } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import JobCard from '../components/JobCard.jsx';
import JobFilters from '../components/JobFilters.jsx';
import { Empty, ErrorBox, Loading } from '../components/ui.jsx';
import { GOOD_RECOMMENDATIONS } from '../utils/format.js';

const FILTER_KEYS = ['q', 'location', 'company', 'roleCategory', 'workMode', 'maxExperience', 'minScore', 'postedWithinDays', 'sort', 'recommendation', 'page'];

/**
 * mode="recommended": only Strong / Possible / Stretch.
 * mode="all": every active job, recommendation filter available.
 */
export default function JobsPage({ mode = 'all' }) {
    const [params, setParams] = useSearchParams();
    const recommended = mode === 'recommended';

    const query = Object.fromEntries(FILTER_KEYS.map(key => [key, params.get(key) || undefined]));
    if (recommended) query.recommendation = GOOD_RECOMMENDATIONS.join(',');
    query.limit = 20;

    const { data, error, loading, reload } = useApi(`/jobs${toQuery(query)}`);

    const onChange = (key, value) => {
        const next = new URLSearchParams(params);
        if (value) next.set(key, value); else next.delete(key);
        if (key !== 'page') next.delete('page');
        setParams(next);
    };

    const page = Number(params.get('page') || 1);

    return (
        <section>
            <h1>{recommended ? 'Recommended jobs' : 'All jobs'}</h1>
            {recommended && <p className="muted">Strong matches, possible matches and stretch roles, best first.</p>}

            <JobFilters key={params.toString()} params={params} onChange={onChange} lockRecommendations={recommended} />

            {loading && !data && <Loading />}
            {error && <ErrorBox message={error} onRetry={reload} />}

            {data && (
                <>
                    <p className="muted small" aria-live="polite">{data.count} job{data.count === 1 ? '' : 's'} · page {data.page} of {data.pages}</p>

                    {!data.jobs.length ? (
                        <Empty title="No jobs match these filters">Try removing a filter or two.</Empty>
                    ) : (
                        <div className="job-grid">
                            {data.jobs.map(job => <JobCard key={job._id} job={job} />)}
                        </div>
                    )}

                    {data.pages > 1 && (
                        <nav className="pagination" aria-label="Pages">
                            <button type="button" className="btn" disabled={page <= 1} onClick={() => onChange('page', String(page - 1))}>← Previous</button>
                            <span className="muted small">Page {page} of {data.pages}</span>
                            <button type="button" className="btn" disabled={page >= data.pages} onClick={() => onChange('page', String(page + 1))}>Next →</button>
                        </nav>
                    )}
                </>
            )}
        </section>
    );
}
