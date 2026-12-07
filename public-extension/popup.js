/*
 * Apply Assistant popup. Touches the current tab only when a button is
 * clicked (activeTab + scripting). No accounts; the only network request is
 * downloading a LinkedIn post whose link the user pastes (no cookies sent).
 */
(function popup() {
    'use strict';

    const $ = id => document.getElementById(id);
    const state = { tab: null, profile: null, post: null, hasCv: false };
    const GMAIL_ACCESS = { origins: ['https://mail.google.com/*'] };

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
        state.hasCv = Boolean((await ApplyStore.getCv())?.base64);
        $('post-gmail').textContent = state.hasCv ? 'Open in Gmail with my CV' : 'Open in Gmail';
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

    function showPost(page) {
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
        $('post-meta').textContent = {
            selection: 'Read from the text you selected.', post: 'Read from the post.', link: 'Read from the link you pasted.', paste: 'Read from the text you pasted.'
        }[page.from] || 'Read from this page.';
        writeEmail();

        if (!parsed.emails.length) show('No email address found in this post. Type the HR email (or apply on the company site).', 'error');
        else if (parsed.emails.length > 1) show('Several emails found: pick the recruiter\'s.');
        else show('Check the email, then open it in Gmail and attach your CV.', 'ok');
    }

    $('post').addEventListener('click', async () => {
        try {
            show('Reading the post…');
            showPost(await inject(() => globalThis.CareerAgentAutofill.postText()));
        } catch (error) {
            show(error.message, 'error');
        }
    });

    // ---------- paste a LinkedIn post link ----------

    // www., in., m. … linkedin.com and the app's lnkd.in short links.
    const LINKEDIN_HOST = /(^|\.)linkedin\.com$|^lnkd\.in$/i;
    const LINKEDIN_ACCESS = { origins: ['https://*.linkedin.com/*', 'https://lnkd.in/*'] };
    const LOGIN_WALL = /linkedin\.com\/(login|authwall|checkpoint|uas\/login|signup)/i;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

    /**
     * Fast path (about 1 second, no tab): download the post page's HTML and read
     * the text from it. Public posts have it in the HTML. Sends no cookies, so
     * LinkedIn sees an ordinary logged-out visit. null when that isn't enough.
     */
    async function fetchLinkedInPost(url) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        try {
            const response = await fetch(url, { credentials: 'omit', redirect: 'follow', signal: controller.signal, headers: { Accept: 'text/html' } });
            if (!response.ok || LOGIN_WALL.test(response.url || '')) return null;
            if (!/(^|\.)linkedin\.com$/i.test(new URL(response.url || url).hostname)) return null;
            const post = ApplyLinkedIn.postFromHtml(await response.text());
            return post ? { text: post.text, url, from: 'link' } : null;
        } catch {
            return null; // offline, blocked or too slow: use the tab instead
        } finally {
            clearTimeout(timer);
        }
    }

    /** Fast path first; otherwise open the post in a hidden tab (needs you logged in). */
    async function readLinkedInPost(url) {
        return (await fetchLinkedInPost(url)) || readInBackgroundTab(url);
    }

    /** Opens the post in a hidden tab of the user's own Chrome, reads it, closes the tab. */
    async function readInBackgroundTab(url) {
        show('Opening the post in a hidden tab… (a few seconds)');
        const tab = await chrome.tabs.create({ url, active: false });
        try {
            const deadline = Date.now() + 15000;
            let best = null;
            while (Date.now() < deadline) {
                await wait(400);
                const current = await chrome.tabs.get(tab.id).catch(() => null);
                if (!current) throw new Error('The LinkedIn tab was closed before the post loaded.');
                if (LOGIN_WALL.test(current.url || '')) throw new Error('LinkedIn asked you to log in. Log in to LinkedIn in Chrome once, then paste the link again.');
                // Read as soon as the post is on the page; don't wait for every image and script.
                if (!/^https:\/\/([a-z0-9-]+\.)*linkedin\.com\//i.test(current.url || '')) continue;
                let page;
                try {
                    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/rules.js', 'lib/autofill.js'] });
                    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.CareerAgentAutofill.postText() });
                    page = result?.result;
                } catch {
                    continue; // still navigating
                }
                if (!page?.text) continue;
                if (page.from === 'post' && page.text.length >= 40) return { ...page, url, from: 'link' };
                if (!best || page.text.length > best.text.length) best = page;
            }
            if (best?.text.includes('@')) return { ...best, url, from: 'link' };
            throw new Error('Couldn\'t find the post on that page. Check you\'re logged in to LinkedIn, or open the post and click "Email HR from this post".');
        } finally {
            chrome.tabs.remove(tab.id).catch(() => {});
        }
    }

    /**
     * The LinkedIn link in what was pasted (https), or null. Accepts a bare link or a
     * short share message around it ("Check out this post: https://lnkd.in/…").
     */
    function linkedInLink(value) {
        const found = String(value).match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:linkedin\.com|lnkd\.in)\/[^\s<>"']*/i);
        if (!found || String(value).replace(found[0], '').trim().length > 120) return null;
        try {
            const url = new URL(/^https?:/i.test(found[0]) ? found[0] : `https://${found[0]}`);
            if (!LINKEDIN_HOST.test(url.hostname)) return null;
            url.protocol = 'https:';
            return url.href;
        } catch {
            return null;
        }
    }
    const pending = chrome.storage.session; // cleared when Chrome closes

    async function checkPasted(value) {
        $('paste-check').disabled = true;
        try {
            const link = linkedInLink(value);
            if (link) {
                show('Reading the post…');
                showPost(await readLinkedInPost(link));
            } else if (/^https?:\/\//i.test(value) && !/\s/.test(value)) {
                throw new Error(`That isn't a LinkedIn link (${value.slice(0, 60)}). For other sites, open the page and click "Email HR from this post", or paste the post text here.`);
            } else if (value.length >= 20) {
                showPost({ text: value.slice(0, 12000), url: '', from: 'paste' });
            } else {
                throw new Error('Paste a LinkedIn post link, or the full post text.');
            }
        } catch (error) {
            show(error.message, 'error');
        } finally {
            $('paste-check').disabled = false;
        }
    }

    /** A job description pasted from WhatsApp, email or any site: no network, no permission. */
    function readPastedText(text) {
        const typedLink = $('paste-url').value.trim();
        // Keep a link for "My applications": the one typed above, else the first link in the text.
        const link = /^https?:\/\/\S+$/i.test(typedLink) ? typedLink : (text.match(/https?:\/\/[^\s<>"')]+/i)?.[0] || '');
        showPost({ text: text.slice(0, 12000), url: link, from: 'paste' });
    }

    function onRead() {
        const text = $('paste-text').value.trim();
        if (text.length >= 20) return readPastedText(text);
        const value = $('paste-url').value.trim();
        if (!value) return show(text ? 'That description is too short. Paste the whole message.' : 'Paste a LinkedIn link or a job description first.', 'error');
        if (!linkedInLink(value)) return checkPasted(value);
        // Remember the link: on macOS Chrome's permission prompt can close this popup.
        pending.set({ pendingPostUrl: value });
        // Must be called straight from the click. Asked only once (Chrome: "Read your data on linkedin.com").
        chrome.permissions.request(LINKEDIN_ACCESS).then(allowed => {
            pending.remove('pendingPostUrl');
            if (allowed) checkPasted(value);
            else show('Reading a pasted link needs access to linkedin.com. You can still open the post and click "Email HR from this post".', 'error');
        }).catch(error => show(error.message, 'error'));
    }

    $('paste-form').addEventListener('submit', event => {
        event.preventDefault();
        onRead();
    });
    // Ctrl/Cmd + Enter in the description box = Read.
    $('paste-text').addEventListener('keydown', event => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            onRead();
        }
    });
    // Pasting a link is enough once LinkedIn access was given (the first time needs a click on Read).
    $('paste-url').addEventListener('paste', () => setTimeout(async () => {
        const value = $('paste-url').value.trim();
        if (!linkedInLink(value)) return;
        if (await chrome.permissions.contains(LINKEDIN_ACCESS)) checkPasted(value);
        else show('Click Read. The first time, Chrome asks to let Apply Assistant read linkedin.com.');
    }, 0));

    async function resumePending() {
        const { pendingPostUrl } = await pending.get('pendingPostUrl');
        if (!pendingPostUrl || $('main').hidden) return;
        await pending.remove('pendingPostUrl');
        if (!(await chrome.permissions.contains(LINKEDIN_ACCESS))) return;
        $('paste-url').value = pendingPostUrl;
        checkPasted(pendingPostUrl);
    }

    $('post-write').addEventListener('click', writeEmail);

    function draftOrError() {
        const to = selectedEmail();
        if (!/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]{2,}$/.test(to)) {
            show('Add the HR email address first.', 'error');
            return null;
        }
        return { to, subject: $('post-subject').value.trim(), body: $('post-body').value, from: ApplyCompose.sendingAccount(state.profile) };
    }

    async function track(channel) {
        await ApplyStore.addApplication({
            title: $('post-title').value.trim() || 'Job (from a post)', company: $('post-company').value.trim() || '—',
            url: state.post?.url || '', channel, contact: selectedEmail(), status: 'Applied'
        });
    }

    $('post-gmail').addEventListener('click', () => {
        const draft = draftOrError();
        if (!draft) return;
        const saved = track('Email (Gmail)');
        if (!state.hasCv) {
            saved.then(() => chrome.tabs.create({ url: ApplyCompose.gmailComposeUrl(draft) }));
            return show('Gmail opened. Add your CV in Profile & CV so it can be attached automatically next time.', 'ok');
        }
        // The background worker opens Gmail and attaches the CV (this popup closes when Gmail opens).
        chrome.storage.session.set({ pendingGmail: draft });
        // Must be called straight from the click. Asked once: "Read and change your data on mail.google.com".
        chrome.permissions.request(GMAIL_ACCESS).then(async allowed => {
            await saved;
            if (allowed) {
                show('Opening Gmail and attaching your CV…', 'ok');
                chrome.runtime.sendMessage({ type: 'open-gmail' });
            } else {
                await chrome.storage.session.remove('pendingGmail');
                chrome.tabs.create({ url: ApplyCompose.gmailComposeUrl(draft) });
                show('Gmail opened. Attach your CV with the paperclip, then press Send.', 'ok');
            }
        }).catch(error => show(error.message, 'error'));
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

    init().then(resumePending).catch(error => show(error.message, 'error'));
})();
