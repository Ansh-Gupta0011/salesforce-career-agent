/*
 * Apply Assistant popup. Touches the current tab only when a button is
 * clicked (activeTab + scripting). No network requests, no accounts.
 */
(function popup() {
    'use strict';

    const $ = id => document.getElementById(id);
    const state = { tab: null, profile: null, post: null };

    function show(message, tone = '') {
        $('result').className = `small ${tone}`;
        $('result').textContent = message;
    }

    function openOptions(section) {
        chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${section ? `#${section}` : ''}`) });
        window.close();
    }

    async function inject(func, args = []) {
        if (!state.tab?.id || !/^https?:/.test(state.tab.url || '')) {
            throw new Error('Open a job application or hiring post page first, then click here.');
        }
        await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, files: ['lib/rules.js', 'lib/autofill.js'] });
        const [result] = await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, func, args });
        return result?.result;
    }

    function profileComplete(profile) {
        return Boolean(profile?.fullName && profile?.email);
    }

    async function init() {
        [state.tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        state.profile = await ApplyStore.getProfile();
        const ready = profileComplete(state.profile);
        $('setup').hidden = ready;
        $('main').hidden = !ready;
    }

    $('open-setup').addEventListener('click', () => openOptions('profile'));
    $('open-profile').addEventListener('click', event => { event.preventDefault(); openOptions('profile'); });
    $('open-applications').addEventListener('click', event => { event.preventDefault(); openOptions('applications'); });

    $('fill').addEventListener('click', async () => {
        try {
            const report = await inject(profile => {
                const result = globalThis.CareerAgentAutofill.fill(profile);
                globalThis.CareerAgentAutofill.showBanner(result);
                return result;
            }, [state.profile]);
            const lines = [`Filled ${report.filled.length} field(s), outlined in blue.`];
            if (report.needsYou.length) lines.push(`Needs your answer:\n• ${report.needsYou.slice(0, 6).join('\n• ')}`);
            lines.push('Check everything, then submit on the site. Multi-step forms: click Autofill on each step.');
            show(lines.join('\n'), report.filled.length ? 'ok' : '');
        } catch (error) {
            show(`Could not fill this page: ${error.message}`, 'error');
        }
    });

    $('cv').addEventListener('click', async () => {
        try {
            const cv = await ApplyStore.getCv();
            if (!cv) return show('Add your CV first (Profile & CV).', 'error');
            const result = await inject(file => globalThis.CareerAgentAutofill.attachCv(file), [{ base64: cv.base64, fileName: cv.name, mimeType: cv.type }]);
            show(result.attached ? `Attached ${result.fileName}.` : result.reason, result.attached ? 'ok' : 'error');
        } catch (error) {
            show(error.message, 'error');
        }
    });

    $('applied').addEventListener('click', async () => {
        try {
            const info = await inject(() => globalThis.CareerAgentAutofill.pageInfo());
            const title = info.title || info.documentTitle || 'Job application';
            const company = info.siteName || new URL(info.url).hostname.replace(/^www\./, '');
            if (!window.confirm(`Save this to your applications?\n\n“${title}”\n${company}`)) return show('Nothing saved.');
            const { added } = await ApplyStore.addApplication({ title, company, url: info.url, channel: 'Website' });
            show(added ? 'Saved to My applications.' : 'Already in My applications (updated).', 'ok');
        } catch (error) {
            show(error.message, 'error');
        }
    });

    // ---------- email HR from a hiring post ----------

    function selectedEmail() {
        return $('post-email-select').hidden ? $('post-email').value.trim() : $('post-email-select').value;
    }

    function writeEmail() {
        const draft = ApplyCompose.composeEmail({
            profile: state.profile,
            post: { title: $('post-title').value.trim(), company: $('post-company').value.trim(), text: state.post?.text || '' },
            recruiterName: $('post-recruiter').value.trim()
        });
        $('post-subject').value = draft.subject;
        $('post-body').value = draft.body;
    }

    $('post').addEventListener('click', async () => {
        try {
            show('Reading the post…');
            const page = await inject(() => globalThis.CareerAgentAutofill.postText());
            const parsed = ApplyCompose.parsePost(page.text);
            state.post = { ...parsed, text: page.text, url: page.url };

            $('post-panel').hidden = false;
            $('post-title').value = parsed.title;
            $('post-company').value = parsed.company;
            const select = $('post-email-select');
            select.replaceChildren(...parsed.emails.map(email => new Option(email, email)));
            select.hidden = parsed.emails.length < 2;
            $('post-email').hidden = parsed.emails.length >= 2;
            $('post-email').value = parsed.emails[0] || '';
            $('post-meta').textContent = page.from === 'selection' ? 'Read from the text you selected.' : page.from === 'post' ? 'Read from the post.' : 'Read from this page.';
            writeEmail();

            if (!parsed.emails.length) show('No email address found in this post. Type the HR email, or select the post text and try again.', 'error');
            else if (parsed.emails.length > 1) show('Several emails found: pick the recruiter\'s.');
            else show('Check the email, then open it in Gmail and attach your CV.', 'ok');
        } catch (error) {
            show(error.message, 'error');
        }
    });

    $('post-write').addEventListener('click', writeEmail);

    function draftOrError() {
        const to = selectedEmail();
        if (!/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]{2,}$/.test(to)) {
            show('Add the HR email address first.', 'error');
            return null;
        }
        return { to, subject: $('post-subject').value.trim(), body: $('post-body').value };
    }

    async function track(channel) {
        await ApplyStore.addApplication({
            title: $('post-title').value.trim() || 'Job (from a post)', company: $('post-company').value.trim() || '—',
            url: state.post?.url || '', channel, contact: selectedEmail(), status: 'Applied'
        });
    }

    $('post-gmail').addEventListener('click', async () => {
        const draft = draftOrError();
        if (!draft) return;
        await track('Email (Gmail)');
        chrome.tabs.create({ url: ApplyCompose.gmailComposeUrl(draft) });
        show('Gmail opened. Attach your CV, check the email, then press Send. Saved to My applications.', 'ok');
    });

    $('post-mail').addEventListener('click', async () => {
        const draft = draftOrError();
        if (!draft) return;
        await track('Email');
        chrome.tabs.create({ url: ApplyCompose.mailtoUrl(draft) });
    });

    $('post-copy').addEventListener('click', async () => {
        await navigator.clipboard.writeText(`To: ${selectedEmail()}\nSubject: ${$('post-subject').value}\n\n${$('post-body').value}`);
        show('Copied.', 'ok');
    });

    $('post-download-cv').addEventListener('click', async () => {
        const cv = await ApplyStore.getCv();
        if (!cv) return show('Add your CV first (Profile & CV).', 'error');
        const bytes = Uint8Array.from(atob(cv.base64), char => char.charCodeAt(0));
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes], { type: cv.type })), download: cv.name });
        link.click();
    });

    init().catch(error => show(error.message, 'error'));
})();
