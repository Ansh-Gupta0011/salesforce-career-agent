/*
 * Apply Assistant — everything is kept in this browser only (chrome.storage.local).
 * Nothing is sent anywhere: the extension makes no network requests.
 */
(function defineStore(global) {
    'use strict';

    const area = () => global.chrome.storage.local;
    const get = async key => (await area().get(key))[key];
    const set = (key, value) => area().set({ [key]: value });

    async function addApplication(entry) {
        const list = (await get('applications')) || [];
        const url = String(entry.url || '');
        const existing = url && list.find(item => item.url === url);
        if (existing) {
            Object.assign(existing, { ...entry, id: existing.id, date: existing.date });
        } else {
            list.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, date: new Date().toISOString(), status: 'Applied', ...entry });
        }
        await set('applications', list.slice(0, 2000));
        return { added: !existing, count: list.length };
    }

    function csv(rows) {
        const cell = value => {
            const text = String(value ?? '');
            // Leading = + - @ would run as a formula in Excel/Sheets.
            const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
            return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
        };
        return rows.map(row => row.map(cell).join(',')).join('\n');
    }

    global.ApplyStore = {
        getProfile: () => get('profile'),
        saveProfile: profile => set('profile', profile),
        getCv: () => get('cv'),
        saveCv: cv => set('cv', cv),
        removeCv: () => area().remove('cv'),
        getApplications: async () => (await get('applications')) || [],
        saveApplications: list => set('applications', list),
        addApplication,
        clearAll: () => area().clear(),
        csv
    };
})(globalThis);
