(function options() {
    'use strict';

    const $ = id => document.getElementById(id);
    const MAX_CV_BYTES = 4 * 1024 * 1024;
    const NUMBER_FIELDS = ['totalExperienceYears', 'relevantExperienceYears', 'noticePeriodDays', 'currentCtcLpa', 'expectedCtcLpa'];
    const STATUSES = ApplyStore.STATUSES;

    function notice(message, tone = 'ok') {
        const el = $('notice');
        el.className = `notice ${tone}`;
        el.textContent = message;
        clearTimeout(notice.timer);
        notice.timer = setTimeout(() => { el.textContent = ''; el.className = ''; }, 5000);
    }

    // ---------- tabs ----------
    function showTab() {
        const name = (location.hash || '#profile').slice(1);
        for (const section of document.querySelectorAll('.tab')) section.hidden = section.id !== `tab-${name}`;
        for (const link of document.querySelectorAll('nav a')) link.classList.toggle('active', link.dataset.tab === name);
        if (name === 'applications') renderApplications();
    }
    window.addEventListener('hashchange', showTab);

    // ---------- profile ----------
    const form = $('profile-form');

    async function loadProfile() {
        const profile = (await ApplyStore.getProfile()) || {};
        for (const element of form.elements) {
            if (!element.name) continue;
            const value = profile[element.name];
            element.value = Array.isArray(value) ? value.join(', ') : (value ?? '');
        }
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const data = {};
        for (const element of form.elements) {
            if (!element.name) continue;
            const raw = element.value.trim();
            if (NUMBER_FIELDS.includes(element.name)) data[element.name] = raw === '' ? null : Number(raw);
            else if (element.name === 'skills') data.skills = [...new Set(raw.split(',').map(skill => skill.trim()).filter(Boolean))].slice(0, 40);
            else data[element.name] = raw;
        }
        await ApplyStore.saveProfile(data);
        notice('Profile saved. Open a job form and click the extension to fill it.');
    });

    // ---------- CV ----------
    async function renderCv() {
        const cv = await ApplyStore.getCv();
        $('cv-current').textContent = cv ? `${cv.name} · ${Math.round(cv.size / 1024)} KB · added ${new Date(cv.savedAt).toLocaleDateString()}` : 'No CV yet.';
        $('cv-remove').hidden = !cv;
    }

    $('cv-file').addEventListener('change', async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        if (file.size > MAX_CV_BYTES) return notice('That file is larger than 4 MB. Please use a smaller PDF.', 'error');
        if (!/\.(pdf|docx?)$/i.test(file.name)) return notice('Please choose a PDF or Word file.', 'error');
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        await ApplyStore.saveCv({ name: file.name, type: file.type || 'application/pdf', size: file.size, base64: btoa(binary), savedAt: new Date().toISOString() });
        await renderCv();
        notice('CV saved.');
    });

    $('cv-remove').addEventListener('click', async () => {
        if (!window.confirm('Remove your CV from the extension?')) return;
        await ApplyStore.removeCv();
        await renderCv();
    });

    // ---------- applications ----------
    async function renderApplications() {
        const query = $('app-search').value.trim().toLowerCase();
        const list = (await ApplyStore.getApplications())
            .filter(item => !query || `${item.title} ${item.company}`.toLowerCase().includes(query));
        const rows = list.map(item => {
            const tr = document.createElement('tr');
            const cell = text => Object.assign(document.createElement('td'), { textContent: text });

            const role = document.createElement('td');
            if (/^https?:/.test(item.url || '')) {
                role.append(Object.assign(document.createElement('a'), { href: item.url, textContent: item.title, target: '_blank', rel: 'noopener' }));
            } else {
                role.textContent = item.title;
            }

            const status = document.createElement('select');
            status.setAttribute('aria-label', `Status of ${item.title}`);
            status.append(...STATUSES.map(name => new Option(name, name, false, name === item.status)));
            status.addEventListener('change', async () => {
                const all = await ApplyStore.getApplications();
                const found = all.find(entry => entry.id === item.id);
                if (found) found.status = status.value;
                await ApplyStore.saveApplications(all);
            });
            const statusCell = document.createElement('td');
            statusCell.append(status);

            const remove = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Remove', className: 'link' });
            remove.addEventListener('click', async () => {
                if (!window.confirm(`Remove “${item.title}”?`)) return;
                await ApplyStore.saveApplications((await ApplyStore.getApplications()).filter(entry => entry.id !== item.id));
                renderApplications();
            });
            const removeCell = document.createElement('td');
            removeCell.append(remove);

            tr.append(cell(new Date(item.date).toLocaleDateString()), role, cell(item.company), cell(item.channel || ''), statusCell, removeCell);
            return tr;
        });
        $('app-rows').replaceChildren(...rows);
        $('app-empty').hidden = rows.length > 0;
    }

    $('app-search').addEventListener('input', renderApplications);

    function download(name, type, content) {
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([content], { type })), download: name });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    $('app-export').addEventListener('click', async () => {
        const list = await ApplyStore.getApplications();
        const rows = [ApplyStore.CSV_COLUMNS,
            ...list.map(item => [item.date.slice(0, 10), item.title, item.company, item.channel, item.contact, item.status, item.url])];
        download(`applications-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv', ApplyStore.csv(rows));
    });

    $('app-sample').addEventListener('click', () => {
        download('applications-sample.csv', 'text/csv', `${ApplyStore.SAMPLE_CSV}\n`);
    });

    $('app-import').addEventListener('change', async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        if (file.size > 1024 * 1024) return notice('That file is larger than 1 MB.', 'error');
        if (!/\.csv$/i.test(file.name)) return notice('Please choose a .csv file (in Excel: File → Save As → CSV).', 'error');
        const { entries, errors } = ApplyStore.applicationsFromCsv(await file.text());
        if (!entries.length) return notice(errors[0] || 'No applications found in that file.', 'error');
        const { added, skipped } = await ApplyStore.importApplications(entries);
        await renderApplications();
        const parts = [`Imported ${added} application${added === 1 ? '' : 's'}.`];
        if (skipped) parts.push(`${skipped} already in your list.`);
        if (errors.length) parts.push(`${errors.length} row${errors.length === 1 ? '' : 's'} skipped: ${errors.slice(0, 3).join(' ')}${errors.length > 3 ? ' …' : ''}`);
        notice(parts.join(' '), errors.length ? 'error' : 'ok');
    });

    // ---------- backup / restore / delete ----------
    $('data-export').addEventListener('click', async () => {
        const backup = { app: 'apply-assistant', version: 1, profile: await ApplyStore.getProfile(), cv: await ApplyStore.getCv(), applications: await ApplyStore.getApplications() };
        download(`apply-assistant-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json', JSON.stringify(backup));
    });

    $('data-import').addEventListener('change', async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        try {
            const backup = JSON.parse(await file.text());
            if (backup.app !== 'apply-assistant') throw new Error('Not an Apply Assistant backup');
            const parts = [backup.profile && 'profile', backup.cv?.base64 && 'CV', Array.isArray(backup.applications) && 'applications'].filter(Boolean);
            if (!parts.length) throw new Error('The file has nothing to restore');
            if (!window.confirm(`Replace your current ${parts.join(', ')} with the ones in this file?`)) return;
            if (backup.profile) await ApplyStore.saveProfile(backup.profile);
            if (backup.cv?.base64) await ApplyStore.saveCv(backup.cv);
            if (Array.isArray(backup.applications)) await ApplyStore.saveApplications(backup.applications);
            await Promise.all([loadProfile(), renderCv(), renderApplications()]);
            notice(`Restored: ${parts.join(', ')}. Check the Profile tab and fill anything still empty.`);
        } catch (error) {
            notice(`Could not restore: ${error.message}`, 'error');
        }
    });

    $('data-clear').addEventListener('click', async () => {
        if (!window.confirm('Delete your profile, CV and all applications from this browser? This cannot be undone.')) return;
        await ApplyStore.clearAll();
        await Promise.all([loadProfile(), renderCv()]);
        notice('Everything deleted.');
    });

    Promise.all([loadProfile(), renderCv()]).then(showTab);
})();
