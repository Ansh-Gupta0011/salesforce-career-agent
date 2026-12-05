/*
 * Minimal robots.txt check (User-agent: * group, Allow/Disallow prefixes).
 * If robots.txt can't be fetched we treat the site as NOT allowed, to stay
 * on the safe side for a tool that only needs a careers/contact page.
 */

export function parseRobots(text = '') {
    const rules = [];
    let applies = false;
    let previousWasAgent = false;

    for (const rawLine of String(text).split(/\r?\n/)) {
        const line = rawLine.replace(/#.*/, '').trim();
        if (!line) continue;

        const [key, ...rest] = line.split(':');
        const field = key.trim().toLowerCase();
        const value = rest.join(':').trim();

        if (field === 'user-agent') {
            // Consecutive User-agent lines share one group.
            applies = (previousWasAgent && applies) || value === '*';
            previousWasAgent = true;
            continue;
        }

        previousWasAgent = false;

        if (applies && (field === 'disallow' || field === 'allow')) {
            rules.push({ allow: field === 'allow', path: value });
        }
    }

    return rules;
}

export function isPathAllowed(rules, path) {
    let best = null;

    for (const rule of rules) {
        if (!rule.path) continue; // "Disallow:" (empty) allows everything
        if (path.startsWith(rule.path) && (!best || rule.path.length > best.path.length)) {
            best = rule;
        }
    }

    return best ? best.allow : true;
}
