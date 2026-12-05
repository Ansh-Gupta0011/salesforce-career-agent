/*
 * Career Agent popup. Talks only to the local agent (localhost:5050) with the
 * pairing key from config.local.js, and touches the current tab only when a
 * button is clicked (activeTab + scripting).
 */
(function popup() {
    'use strict';

    const config = globalThis.CAREER_AGENT_CONFIG || {};
    const $ = id => document.getElementById(id);
    const state = { tab: null, match: null };

    function show(message, tone = '') {
        const el = $('result');
        el.className = `small ${tone}`;
        el.textContent = message;
    }

    async function api(path, { method = 'GET', body } = {}) {
        const headers = { 'X-Extension-Token': config.token || '', 'X-Requested-With': 'career-agent' };
        if (body) headers['Content-Type'] = 'application/json';

        let res;
        try {
            res = await fetch(`${config.apiBase}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
        } catch {
            throw new Error('Your Career Agent is not running. Start it with: npm run dev');
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
        return data;
    }

    async function inject(func, args = []) {
        await chrome.scripting.executeScript({ target: { tabId: state.tab.id, allFrames: false }, files: ['fieldRules.js', 'autofill.js'] });
        const [result] = await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, func, args });
        return result?.result;
    }

    function renderMatch() {
        const { job, application } = state.match || {};
        if (!job) {
            $('job').hidden = true;
            $('applied').textContent = 'Save job & mark as applied';
            return;
        }
        $('job').hidden = false;
        $('job-title').textContent = job.title;
        $('job-meta').textContent = `${job.company} · ${job.recommendation} · ${job.matchScore}%`
            + (application ? ` · ${application.status}` : '');
        $('applied').textContent = application?.status === 'Applied' ? 'Already marked as applied' : 'Mark as applied';
        $('applied').disabled = application?.status === 'Applied';
    }

    async function init() {
        if (!config.apiBase || !config.token) {
            $('status').textContent = 'Not paired yet. Run "npm run extension:setup" in the project, then reload the extension.';
            return;
        }

        [state.tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!state.tab?.url || !/^https?:/.test(state.tab.url)) {
            // New tab, chrome:// pages etc.: the page buttons can't work here, but pasting a post can.
            try {
                await api('/api/extension/profile');
                $('status').textContent = 'Paste a hiring post below, or open the post / an application page and click the extension there.';
                $('paste').open = true;
                $('paste-check').disabled = false;
            } catch (error) {
                $('status').textContent = error.message;
            }
            return;
        }
        $('paste-check').disabled = false;

        try {
            state.match = await api(`/api/extension/match?url=${encodeURIComponent(state.tab.url)}`);
            const { profile } = await api(`/api/extension/profile?url=${encodeURIComponent(state.tab.url)}`);
            state.profile = profile;
            $('status').textContent = state.match.job ? 'This job is in your list.' : 'This page is not in your job list yet.';
            $('fill').disabled = false;
            $('cv').disabled = !profile.hasCv;
            $('applied').disabled = false;
            $('post').disabled = false;
            renderMatch();
        } catch (error) {
            $('status').textContent = error.message;
        }
    }

    $('fill').addEventListener('click', async () => {
        try {
            const report = await inject(profile => {
                const result = globalThis.CareerAgentAutofill.fill(profile);
                globalThis.CareerAgentAutofill.showBanner(result);
                return result;
            }, [state.profile]);

            const lines = [`Filled ${report.filled.length} field(s).`];
            if (report.needsYou.length) lines.push(`Needs your answer:\n• ${report.needsYou.slice(0, 6).join('\n• ')}`);
            lines.push('Review, then submit on the site yourself. Multi-step forms: click Autofill again on each step.');
            show(lines.join('\n'), report.filled.length ? 'ok' : '');
        } catch (error) {
            show(`Could not fill this page: ${error.message}`, 'error');
        }
    });

    $('cv').addEventListener('click', async () => {
        try {
            const cv = await api('/api/extension/cv');
            const result = await inject(file => globalThis.CareerAgentAutofill.attachCv(file), [{ base64: cv.base64, fileName: cv.fileName, mimeType: cv.mimeType }]);
            show(result.attached ? `Attached ${result.fileName}.` : result.reason, result.attached ? 'ok' : 'error');
        } catch (error) {
            show(error.message, 'error');
        }
    });

    $('applied').addEventListener('click', async () => {
        try {
            let jobId = state.match?.job?._id;

            if (!jobId) {
                const info = await inject(() => globalThis.CareerAgentAutofill.pageInfo());
                const company = info.siteName && !/linkedin|naukri|indeed|glassdoor|foundit/i.test(info.siteName) ? info.siteName : 'Unknown company';
                // This page isn't in the job list: confirm, so a random page is never saved as a job by accident.
                const title = info.title || info.documentTitle || 'Job application';
                if (!window.confirm(`This page is not in your job list.\n\nSave it as a job and mark it as applied?\n\n“${title}” — ${company}`)) {
                    show('Nothing saved.');
                    return;
                }
                const saved = await api('/api/jobs', {
                    method: 'POST',
                    body: { title: info.title || info.documentTitle || 'Job application', company, jobUrl: state.tab.url, description: info.description, source: 'Manual (extension)' }
                });
                jobId = saved.job._id;
            }

            await api('/api/applications', { method: 'POST', body: { jobId, status: 'Applied', channel: 'Portal' } });
            show('Marked as applied in your tracker.', 'ok');
            state.match = await api(`/api/extension/match?url=${encodeURIComponent(state.tab.url)}`);
            renderMatch();
        } catch (error) {
            show(error.message, 'error');
        }
    });

    // ---------- Email HR from a hiring post ----------

    function postEmail() {
        return $('post-email-select').hidden ? $('post-email').value.trim() : $('post-email-select').value;
    }

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

    /*
     * LinkedIn link only: open it in a background tab of YOUR Chrome (where you're
     * logged in), read the post like "Email HR from this post" does, close the tab.
     * One page view, only when you ask. The agent's server never opens LinkedIn.
     */
    async function readLinkedInPost(url) {
        const tab = await chrome.tabs.create({ url, active: false });
        try {
            const deadline = Date.now() + 20000;
            let best = null;
            while (Date.now() < deadline) {
                await wait(1200);
                const current = await chrome.tabs.get(tab.id).catch(() => null);
                if (!current) throw new Error('The LinkedIn tab was closed before the post loaded.');
                if (/linkedin\.com\/(login|authwall|checkpoint|uas\/login|signup)/i.test(current.url || '')) {
                    throw new Error('LinkedIn asked for a login. Log in to LinkedIn in Chrome once, then paste the link again.');
                }
                if (current.status !== 'complete') continue;
                let page;
                try {
                    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['fieldRules.js', 'autofill.js'] });
                    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.CareerAgentAutofill.postText() });
                    page = result?.result;
                } catch {
                    continue; // page still navigating
                }
                if (!page?.text) continue;
                if (page.from === 'post' && page.text.length >= 40) return page;
                if (!best || page.text.length > best.text.length) best = page;
            }
            if (best && best.text.includes('@')) return best;
            throw new Error('Couldn\'t find the post on that page. Check you\'re logged in to LinkedIn, or open the post and click "Email HR from this post".');
        } finally {
            chrome.tabs.remove(tab.id).catch(() => {});
        }
    }

    // From a pasted link (and/or text). Works on any tab, including a new tab.
    async function checkPasted() {
        const url = $('paste-url').value.trim();
        let text = $('paste-text').value.trim();
        if (!url && !text) return show('Paste the post link first.', 'error');
        $('paste-check').disabled = true;
        try {
            let from = 'paste';
            if (/^https?:\/\/([a-z0-9-]+\.)?linkedin\.com\//i.test(url) && text.length < 20) {
                show('Opening the post in the background and reading it… (about 5–10 seconds)');
                const page = await readLinkedInPost(url);
                text = page.text;
                from = 'link';
            } else {
                show('Reading the post…');
            }
            state.post = { url, text };
            const { preview } = await api('/api/posts/preview', { method: 'POST', body: state.post });
            renderPreview(preview, from);
        } catch (error) {
            show(error.message, 'error');
        } finally {
            $('paste-check').disabled = false;
        }
    }

    $('paste-check').addEventListener('click', checkPasted);
    // Pasting a link is enough: check it straight away.
    $('paste-url').addEventListener('paste', () => setTimeout(() => {
        if (/^https?:\/\//i.test($('paste-url').value.trim())) checkPasted();
    }, 0));

    $('post').addEventListener('click', async () => {
        try {
            show('Reading the post…');
            const page = await inject(() => globalThis.CareerAgentAutofill.postText());
            state.post = { url: page.url, text: page.text };
            const { preview } = await api('/api/posts/preview', { method: 'POST', body: state.post });
            renderPreview(preview, page.from);
        } catch (error) {
            show(error.message, 'error');
        }
    });

    function renderPreview(preview, from) {
        $('post-panel').hidden = false;
        $('post-meta').textContent = `${preview.recommendation} · score ${preview.score} · experience asked: ${preview.experience}`
            + (from === 'page' ? ' · tip: select the post text for a cleaner read' : '');
        $('post-warnings').replaceChildren(...preview.warnings.map(text => Object.assign(document.createElement('li'), { textContent: text })));
        $('post-title').value = preview.title;
        $('post-company').value = preview.company === 'Unknown company' ? '' : preview.company;

        const select = $('post-email-select');
        if (preview.emails.length > 1) {
            select.replaceChildren(...preview.emails.map(email => Object.assign(document.createElement('option'), { value: email, textContent: email })));
            select.hidden = false;
            $('post-email').hidden = true;
        } else {
            select.hidden = true;
            $('post-email').hidden = false;
            $('post-email').value = preview.email || '';
        }
        $('post-draft').hidden = false;
        $('post-send').hidden = true;
        show('Check the details, then create the draft.');
    }

    $('post-draft').addEventListener('click', async () => {
        const email = postEmail();
        if (!email) return show('Add the HR email first.', 'error');
        try {
            $('post-draft').disabled = true;
            show('Creating the Gmail draft…');
            const body = {
                ...state.post,
                email,
                title: $('post-title').value.trim() || undefined,
                company: $('post-company').value.trim() || undefined,
                recruiterName: $('post-recruiter').value.trim() || undefined
            };
            const { result } = await api('/api/posts/draft', { method: 'POST', body });
            state.outreachId = result.outreachId;
            state.to = result.to;
            show(result.message, 'ok');
            $('post-draft').hidden = true;
            $('post-send').hidden = result.status !== 'drafted';
        } catch (error) {
            show(error.message, 'error');
        } finally {
            $('post-draft').disabled = false;
        }
    });

    $('post-send').addEventListener('click', async () => {
        if (!window.confirm(`Send this email to ${state.to} now from your Gmail?`)) return;
        try {
            await api(`/api/outreach/${state.outreachId}/send`, { method: 'POST' });
            show(`Sent to ${state.to}. It's in Gmail → Sent, labelled "Apply in Companies".`, 'ok');
            $('post-send').hidden = true;
        } catch (error) {
            show(error.message, 'error');
        }
    });

    init();
})();
