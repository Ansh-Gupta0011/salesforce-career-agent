import { useState } from 'react';

/*
 * Generic single-series horizontal bar chart (same mark rules as
 * RecommendationChart): one hue, baseline-anchored bars with a rounded data
 * end, direct value labels, hover/focus tooltip, chart/table toggle.
 *
 * rows: [{ label, value, tooltip?, id? }]
 */
export default function HBarChart({ title, rows, unit = '', columns = ['Item', 'Value'], onSelect, labelWidth = 170, maxValue }) {
    const [view, setView] = useState('chart');
    const [hover, setHover] = useState(null);
    // Pass maxValue={100} for percentages so bar length is the true share, not relative to the largest bar.
    const max = maxValue ?? Math.max(1, ...rows.map(row => row.value));

    return (
        <div className="card">
            <div className="card-head">
                <h2>{title}</h2>
                <div className="segmented" role="tablist" aria-label="View">
                    <button type="button" role="tab" aria-selected={view === 'chart'} className={view === 'chart' ? 'on' : ''} onClick={() => setView('chart')}>Chart</button>
                    <button type="button" role="tab" aria-selected={view === 'table'} className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>Table</button>
                </div>
            </div>

            {view === 'chart' ? (
                <div className="hbar-chart">
                    {rows.map(row => {
                        const Tag = onSelect ? 'button' : 'div';
                        return (
                            <Tag
                                {...(onSelect ? { type: 'button', onClick: () => onSelect(row) } : {})}
                                key={row.id || row.label}
                                className="hbar-row"
                                style={{ gridTemplateColumns: `${labelWidth}px 1fr 3rem` }}
                                tabIndex={onSelect ? undefined : 0}
                                onMouseEnter={() => setHover(row.label)}
                                onMouseLeave={() => setHover(null)}
                                onFocus={() => setHover(row.label)}
                                onBlur={() => setHover(null)}
                                aria-label={`${row.label}: ${row.value}${unit}`}
                            >
                                <span className="hbar-label">{row.label}</span>
                                <span className="hbar-track">
                                    {row.value > 0 && <span className="hbar-fill" style={{ width: `${(row.value / max) * 100}%` }} />}
                                    {hover === row.label && <span className="tooltip" role="tooltip">{row.tooltip || `${row.value}${unit}`}</span>}
                                </span>
                                <span className="hbar-value">{row.value}{unit}</span>
                            </Tag>
                        );
                    })}
                </div>
            ) : (
                <table className="data-table">
                    <thead><tr><th>{columns[0]}</th><th className="num">{columns[1]}</th></tr></thead>
                    <tbody>
                        {rows.map(row => (
                            <tr key={row.id || row.label}><td>{row.label}</td><td className="num">{row.value}{unit}</td></tr>
                        ))}
                    </tbody>
                </table>
            )}
        </div>
    );
}
