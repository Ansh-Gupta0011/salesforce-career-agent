/*
 * Small shared UI pieces. Status meaning is never carried by color alone:
 * every badge has an icon and a text label.
 */

const RECOMMENDATION_STYLE = {
    'Strong Match': { tone: 'good', icon: '✓' },
    'Possible Match': { tone: 'info', icon: '◐' },
    'Stretch Role': { tone: 'warn', icon: '↗' },
    'Low Match': { tone: 'neutral', icon: '–' },
    'Not Suitable': { tone: 'bad', icon: '✕' },
    Pending: { tone: 'neutral', icon: '…' }
};

export function RecommendationBadge({ value }) {
    const style = RECOMMENDATION_STYLE[value] || RECOMMENDATION_STYLE.Pending;
    return (
        <span className={`badge ${style.tone}`}>
            <span aria-hidden="true">{style.icon}</span>
            {value || 'Pending'}
        </span>
    );
}

export function ScoreMeter({ score, label = 'Match', showValue = true }) {
    const value = Math.max(0, Math.min(100, Number(score) || 0));
    return (
        <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={`${label} score`}>
            <div className="meter-track">
                <div className="meter-fill" style={{ width: `${value}%` }} />
            </div>
            {showValue && <span className="meter-value">{Math.round(value)}%</span>}
        </div>
    );
}

export function StatTile({ label, value, hint }) {
    return (
        <div className="card stat">
            <div className="stat-label">{label}</div>
            <div className="stat-value">{value}</div>
            {hint && <div className="stat-hint">{hint}</div>}
        </div>
    );
}

export function SkillChips({ items = [], tone = 'neutral', empty = 'None' }) {
    if (!items.length) return <span className="muted small">{empty}</span>;
    return (
        <div className="chips">
            {items.map(item => (
                <span key={item} className={`chip ${tone}`}>
                    {tone === 'good' && <span aria-hidden="true">✓ </span>}
                    {tone === 'bad' && <span aria-hidden="true">✕ </span>}
                    {item}
                </span>
            ))}
        </div>
    );
}

export function Loading({ text = 'Loading…' }) {
    return <div className="card muted" role="status">{text}</div>;
}

export function ErrorBox({ message, onRetry }) {
    return (
        <div className="card error-box" role="alert">
            <strong>Something went wrong.</strong> {message}
            {onRetry && <button type="button" className="btn small" onClick={onRetry}>Retry</button>}
        </div>
    );
}

export function Empty({ title, children }) {
    return (
        <div className="card empty">
            <strong>{title}</strong>
            {children && <div className="muted">{children}</div>}
        </div>
    );
}
