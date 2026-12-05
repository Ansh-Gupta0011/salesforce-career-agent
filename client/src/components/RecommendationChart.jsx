import { useState } from 'react';
import { RECOMMENDATION_ORDER } from '../utils/format.js';

/*
 * Single-series horizontal bar chart: how many active jobs fall in each
 * recommendation. One hue (series-1), bars anchored at the baseline with a
 * rounded data end, direct value labels, hover/focus tooltip, table view.
 * Clicking a bar opens the job list filtered to that recommendation.
 */

export default function RecommendationChart({ counts = {}, onSelect }) {
    const [view, setView] = useState('chart');
    const [hover, setHover] = useState(null);

    const rows = RECOMMENDATION_ORDER.map(name => ({ name, value: counts[name] || 0 }));
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    const max = Math.max(1, ...rows.map(row => row.value));

    return (
        <div className="card">
            <div className="card-head">
                <h2>Jobs by recommendation</h2>
                <div className="segmented" role="tablist" aria-label="View">
                    <button type="button" role="tab" aria-selected={view === 'chart'} className={view === 'chart' ? 'on' : ''} onClick={() => setView('chart')}>Chart</button>
                    <button type="button" role="tab" aria-selected={view === 'table'} className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>Table</button>
                </div>
            </div>

            {view === 'chart' ? (
                <div className="hbar-chart">
                    {rows.map(row => {
                        const share = total ? Math.round((row.value / total) * 100) : 0;
                        return (
                            <button
                                type="button"
                                key={row.name}
                                className="hbar-row"
                                onMouseEnter={() => setHover(row.name)}
                                onMouseLeave={() => setHover(null)}
                                onFocus={() => setHover(row.name)}
                                onBlur={() => setHover(null)}
                                onClick={() => onSelect?.(row.name)}
                                aria-label={`${row.name}: ${row.value} jobs (${share}%). Show these jobs.`}
                            >
                                <span className="hbar-label">{row.name}</span>
                                <span className="hbar-track">
                                    {row.value > 0 && <span className="hbar-fill" style={{ width: `${(row.value / max) * 100}%` }} />}
                                    {hover === row.name && (
                                        <span className="tooltip" role="tooltip">
                                            <strong>{row.value}</strong> jobs · {share}% of active
                                        </span>
                                    )}
                                </span>
                                <span className="hbar-value">{row.value}</span>
                            </button>
                        );
                    })}
                </div>
            ) : (
                <table className="data-table">
                    <thead><tr><th>Recommendation</th><th className="num">Jobs</th><th className="num">Share</th></tr></thead>
                    <tbody>
                        {rows.map(row => (
                            <tr key={row.name}>
                                <td>{row.name}</td>
                                <td className="num">{row.value}</td>
                                <td className="num">{total ? Math.round((row.value / total) * 100) : 0}%</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}
