export const RECOMMENDATION_ORDER = ['Strong Match', 'Possible Match', 'Stretch Role', 'Low Match', 'Not Suitable', 'Pending'];

export const GOOD_RECOMMENDATIONS = ['Strong Match', 'Possible Match', 'Stretch Role'];

export function compactNumber(value) {
    if (value === null || value === undefined) return '—';
    return new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function relativeDate(value) {
    if (!value) return 'Unknown date';
    const days = Math.floor((Date.now() - new Date(value).getTime()) / 86400000);
    if (days <= 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days < 30) return `${days} days ago`;
    return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function experienceText(required) {
    const min = required?.overallMinYears;
    if (min === null || min === undefined) return 'Experience not stated';
    const max = required.overallMaxYears;
    return max ? `${min}–${max} yrs` : `${min}+ yrs`;
}

export function locationText(job) {
    const location = job.location || 'Not specified';
    const extra = job.additionalLocations?.length ? ` +${job.additionalLocations.length}` : '';
    // Avoid "Remote · Remote" when the location already names the work mode.
    const mode = job.workMode && job.workMode !== 'Unknown' && !location.toLowerCase().includes(job.workMode.toLowerCase())
        ? ` · ${job.workMode}`
        : '';
    return `${location}${extra}${mode}`;
}
