import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '../api/client.js';

/** GET `path` (re-fetches when it changes). Returns { data, error, loading, reload }. */
export function useApi(path) {
    const [state, setState] = useState({ data: null, error: null, loading: Boolean(path) });
    const [tick, setTick] = useState(0);

    useEffect(() => {
        if (!path) return undefined;
        let cancelled = false;

        setState(previous => ({ ...previous, loading: true }));
        apiGet(path).then(result => {
            if (cancelled) return;
            setState({
                data: result.ok ? result.body : null,
                error: result.ok ? null : result.body?.message || `Request failed (${result.status})`,
                loading: false
            });
        });

        return () => {
            cancelled = true;
        };
    }, [path, tick]);

    const reload = useCallback(() => setTick(value => value + 1), []);

    return { ...state, reload };
}
