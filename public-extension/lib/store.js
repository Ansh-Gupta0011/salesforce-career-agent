/*
 * Apply Assistant — everything is kept in this browser only (chrome.storage.local).
 * Nothing is sent anywhere from here (the only network use is reading a pasted LinkedIn post, in popup.js).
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


    const STATUSES = ['Applied', 'Interview', 'Offer', 'Rejected', 'No reply'];
    const CSV_COLUMNS = ['Date', 'Role', 'Company', 'How', 'Contact', 'Status', 'Link'];
    // Other header names people use for the same column (lower case).
    const HEADER_ALIASES = {
        date: 'Date', 'applied on': 'Date', 'date applied': 'Date', 'applied date': 'Date',
        role: 'Role', title: 'Role', 'job title': 'Role', position: 'Role', job: 'Role',
        company: 'Company', 'company name': 'Company', employer: 'Company', organisation: 'Company', organization: 'Company',
        how: 'How', channel: 'How', source: 'How', 'applied via': 'How', platform: 'How',
        contact: 'Contact', 'hr email': 'Contact', email: 'Contact', recruiter: 'Contact',
        status: 'Status', stage: 'Status',
        link: 'Link', url: 'Link', 'job link': 'Link', 'job url': 'Link'
    };

    const SAMPLE_CSV = [
        CSV_COLUMNS.join(','),
        '2026-11-28,Salesforce Developer,Example Tech Pvt Ltd,Email to HR,hr@example.com,Applied,https://www.linkedin.com/jobs/view/1234567890',
        '2026-11-25,Junior Apex Developer,Sample Cloud Solutions,Company website,,Interview,https://careers.example.com/jobs/42',
        '2026-11-20,"Salesforce Consultant (LWC, Flows)",Demo Systems,Naukri,,No reply,'
    ].join('\n');

    /** RFC 4180-ish: quoted fields, "" escapes, commas/newlines inside quotes, CRLF or LF. */
    function parseCsv(text) {
        const rows = [];
        let row = [];
        let field = '';
        let quoted = false;
        const source = String(text).replace(/^﻿/, '');
        for (let i = 0; i < source.length; i += 1) {
            const char = source[i];
            if (quoted) {
                if (char === '"' && source[i + 1] === '"') { field += '"'; i += 1; }
                else if (char === '"') quoted = false;
                else field += char;
            } else if (char === '"' && field === '') quoted = true;
            else if (char === ',') { row.push(field); field = ''; }
            else if (char === '\n' || char === '\r') {
                if (char === '\r' && source[i + 1] === '\n') i += 1;
                row.push(field); rows.push(row); row = []; field = '';
            } else field += char;
        }
        if (field !== '' || row.length) { row.push(field); rows.push(row); }
        return rows.filter(cells => cells.some(cell => cell.trim() !== ''));
    }

    function toIsoDate(value) {
        const text = String(value || '').trim();
        if (!text) return null;
        let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        let year; let month; let day;
        if (match) [, year, month, day] = match.map(Number);
        else if ((match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [, day, month, year] = match.map(Number); // DD/MM/YYYY (India)
        else return undefined;
        const date = new Date(Date.UTC(year, month - 1, day, 12));
        if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
        return date.toISOString();
    }

    const unformula = value => String(value ?? '').trim().replace(/^'(?=[=+\-@])/, '');

    /**
     * CSV text → { entries, errors }. Needs a header row with at least Role and Company.
     * Bad rows are skipped with a reason; nothing is invented.
     */
    function applicationsFromCsv(text) {
        const rows = parseCsv(text);
        if (!rows.length) return { entries: [], errors: ['The file is empty.'] };
        const columns = rows[0].map(name => HEADER_ALIASES[unformula(name).toLowerCase()] || null);
        if (!columns.includes('Role') || !columns.includes('Company')) {
            return { entries: [], errors: [`The first row must be the column names, with at least Role and Company. Expected: ${CSV_COLUMNS.join(', ')}`] };
        }
        const entries = [];
        const errors = [];
        rows.slice(1, 2001).forEach((cells, index) => {
            const line = index + 2;
            const value = {};
            columns.forEach((column, position) => { if (column && value[column] === undefined) value[column] = unformula(cells[position]); });
            if (!value.Role || !value.Company) return errors.push(`Row ${line}: Role and Company are required.`);
            const date = toIsoDate(value.Date);
            if (date === undefined) return errors.push(`Row ${line}: date "${value.Date}" not understood (use YYYY-MM-DD or DD/MM/YYYY).`);
            const status = STATUSES.find(name => name.toLowerCase() === String(value.Status || '').toLowerCase()) || (value.Status ? null : 'Applied');
            if (!status) return errors.push(`Row ${line}: status "${value.Status}" must be one of ${STATUSES.join(', ')}.`);
            const link = /^https?:\/\//i.test(value.Link || '') ? value.Link : '';
            entries.push({
                title: value.Role.slice(0, 200),
                company: value.Company.slice(0, 200),
                channel: (value.How || '').slice(0, 60),
                contact: (value.Contact || '').slice(0, 200),
                status,
                url: link,
                date: date || new Date().toISOString()
            });
        });
        if (rows.length > 2001) errors.push('Only the first 2000 rows were read.');
        return { entries, errors };
    }

    /** Adds imported entries; skips ones already in the list (same link, or same role + company + day). */
    async function importApplications(entries) {
        const list = (await get('applications')) || [];
        const key = item => item.url || `${item.title}|${item.company}|${String(item.date).slice(0, 10)}`.toLowerCase();
        const seen = new Set(list.map(key));
        let added = 0;
        for (const entry of entries) {
            if (seen.has(key(entry))) continue;
            seen.add(key(entry));
            list.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ...entry });
            added += 1;
        }
        list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        await set('applications', list.slice(0, 2000));
        return { added, skipped: entries.length - added };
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
        importApplications,
        applicationsFromCsv,
        parseCsv,
        STATUSES,
        CSV_COLUMNS,
        SAMPLE_CSV,
        clearAll: () => area().clear(),
        csv
    };
})(globalThis);
