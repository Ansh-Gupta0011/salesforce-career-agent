import { useApi } from '../hooks/useApi.js';
import { RECOMMENDATION_ORDER } from '../utils/format.js';

const WORK_MODES = ['Remote', 'Hybrid', 'Onsite', 'Unknown'];

/*
 * One row of filters above the results. State lives in the URL
 * (useSearchParams), so a filtered view can be bookmarked or shared.
 */
export default function JobFilters({ params, onChange, lockRecommendations }) {
    const { data: facets } = useApi('/jobs/facets');

    const set = (key, value) => onChange(key, value);
    const selected = (params.get('recommendation') || '').split(',').filter(Boolean);

    const toggleRecommendation = name => {
        const next = selected.includes(name) ? selected.filter(item => item !== name) : [...selected, name];
        set('recommendation', next.join(','));
    };

    return (
        <form className="card filters" onSubmit={event => event.preventDefault()} aria-label="Job filters">
            <div className="filter-row">
                <label>Search
                    <input type="search" placeholder="Title or company" defaultValue={params.get('q') || ''}
                        onKeyDown={event => event.key === 'Enter' && set('q', event.currentTarget.value)}
                        onBlur={event => set('q', event.currentTarget.value)} />
                </label>
                <label>Location
                    <input type="text" placeholder="e.g. Jaipur" defaultValue={params.get('location') || ''}
                        onKeyDown={event => event.key === 'Enter' && set('location', event.currentTarget.value)}
                        onBlur={event => set('location', event.currentTarget.value)} />
                </label>
                <label>Company
                    <select value={params.get('company') || ''} onChange={event => set('company', event.target.value)}>
                        <option value="">Any</option>
                        {(facets?.companies || []).map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                </label>
                <label>Category
                    <select value={params.get('roleCategory') || ''} onChange={event => set('roleCategory', event.target.value)}>
                        <option value="">Any</option>
                        {(facets?.roleCategories || []).map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                </label>
                <label>Work mode
                    <select value={params.get('workMode') || ''} onChange={event => set('workMode', event.target.value)}>
                        <option value="">Any</option>
                        {WORK_MODES.map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                </label>
                <label>Max experience
                    <select value={params.get('maxExperience') || ''} onChange={event => set('maxExperience', event.target.value)}>
                        <option value="">Any</option>
                        {[1, 2, 3, 4, 5].map(years => <option key={years} value={years}>≤ {years} yrs (+ unstated)</option>)}
                    </select>
                </label>
                <label>Min score
                    <select value={params.get('minScore') || ''} onChange={event => set('minScore', event.target.value)}>
                        <option value="">Any</option>
                        {[40, 50, 60, 70, 80].map(score => <option key={score} value={score}>{score}+</option>)}
                    </select>
                </label>
                <label>Posted
                    <select value={params.get('postedWithinDays') || ''} onChange={event => set('postedWithinDays', event.target.value)}>
                        <option value="">Any time</option>
                        <option value="1">Last 24 hours</option>
                        <option value="7">Last 7 days</option>
                        <option value="30">Last 30 days</option>
                    </select>
                </label>
                <label>Sort
                    <select value={params.get('sort') || 'posted'} onChange={event => set('sort', event.target.value)}>
                        <option value="posted">Newest first</option>
                        <option value="score">Best match</option>
                        <option value="discovered">Recently found</option>
                    </select>
                </label>
            </div>

            {!lockRecommendations && (
                <fieldset className="filter-row recs">
                    <legend className="small muted">Recommendation</legend>
                    {RECOMMENDATION_ORDER.map(name => (
                        <label key={name} className="check">
                            <input type="checkbox" checked={selected.includes(name)} onChange={() => toggleRecommendation(name)} />
                            {name}
                        </label>
                    ))}
                </fieldset>
            )}
        </form>
    );
}
