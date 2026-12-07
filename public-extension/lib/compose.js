/*
 * Apply Assistant — read a hiring post and write a short, natural email.
 * Pure functions (no DOM, no network). Defines globalThis.ApplyCompose.
 *
 * Conservative: it never invents an email address, a skill or experience.
 * Everything comes from the post text or the user's own profile, and the
 * user reviews the email in Gmail before sending.
 */
(function defineCompose(global) {
    'use strict';

    const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
    // Not a person to write to: no-reply senders, image names, example addresses.
    const IGNORED = /^(no-?reply|donotreply|do-not-reply|mailer-daemon|notifications?)@|\.(png|jpe?g|gif|webp|svg)$|@(example|domain|email)\.(com|org)$|@sentry|@2x\./i;
    const FREE_MAIL = /(^|\.)(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|rediffmail|icloud|proton|protonmail|zoho)\.[a-z.]+$/i;
    const SECOND_LEVEL = /\.(co|com|org|net|ac|gov|edu)\.[a-z]{2}$/i;

    const ROLE_WORDS = 'developer|engineer|consultant|administrator|admin|architect|analyst|designer|manager|lead|specialist|tester|intern|executive|associate|scientist|writer|accountant|officer|coordinator|representative';
    const ROLE = new RegExp(`((?:senior |sr\\.? |junior |jr\\.? |lead |associate |principal |staff )?[A-Za-z][\\w./&+#-]*(?: [A-Za-z][\\w./&+#-]*){0,3} (?:${ROLE_WORDS}))\\b`, 'i');
    const HIRING_ROLE = /(?:hiring|looking for|opening for|position|role|job title|designation|vacancy)\s*(?:of|for|:|-|–)?\s*(?:an?\s+)?([A-Z][A-Za-z ./&+#-]{3,50}?)(?=\s*(?:\n|,|\||!|\.|\(|$| at | in | with | for | - | – ))/;
    const COMPANY_LABEL = /(?:company|organisation|organization|client|employer)\s*(?:name)?\s*[:\-–]\s*([^\n,|•]{2,60})/i;
    const COMPANY_AT = /\b(?:at|@)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})/;

    function extractEmails(text = '') {
        // "hr [at] company [dot] com" / "hr(at)company(dot)com", written to dodge spam bots.
        const plain = String(text)
            .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, '@')
            .replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, '.');
        const found = plain.match(EMAIL) || [];
        return [...new Set(found.map(email => email.toLowerCase().replace(/\.+$/, '')).filter(email => !IGNORED.test(email)))];
    }

    function titleCase(value) {
        return value.replace(/\b([a-z])/g, (_, char) => char.toUpperCase());
    }

    function companyFromEmail(email) {
        const domain = String(email || '').split('@')[1];
        if (!domain || FREE_MAIL.test(domain)) return '';
        const parts = domain.toLowerCase().replace(/^www\./, '').split('.');
        const name = SECOND_LEVEL.test(domain) ? parts[parts.length - 3] : parts[parts.length - 2];
        return name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
    }

    /** { title, company, emails, experience } from a post's text. Empty strings when unsure. */
    function parsePost(text = '') {
        const clean = String(text).replace(/\r/g, '')
            .replace(/[*~]+/g, '') // WhatsApp *bold* / ~strike~
            .replace(/(^|\s)_+|_+(?=\s|$)/gm, '$1') // WhatsApp _italic_ (not the _ inside emails)
            .replace(/[ \t]+/g, ' ').trim();
        const emails = extractEmails(clean);

        const hiring = clean.match(HIRING_ROLE)?.[1];
        const role = hiring && new RegExp(`(${ROLE_WORDS})\\b`, 'i').test(hiring) ? hiring : (clean.match(ROLE)?.[1] || hiring || '');
        const title = role ? titleCase(role.trim().replace(/\s+/g, ' ').replace(/^(a|an|the|we are|we're)\s+/i, '')) : '';

        let company = clean.match(COMPANY_LABEL)?.[1]?.trim() || '';
        if (!company) {
            const at = clean.match(COMPANY_AT)?.[1]?.trim();
            if (at && !/^(LinkedIn|Gmail|Remote|Hybrid|Onsite)$/i.test(at)) company = at;
        }
        if (!company) company = companyFromEmail(emails[0]);

        const experience = clean.match(/(\d+(?:\.\d+)?\s*(?:\+|-|–|to)?\s*\d*\s*\+?\s*(?:years?|yrs?))/i)?.[1] || '';
        return { title, company, emails, experience };
    }

    /** 1.8 -> "nearly 2 years", 2.3 -> "over 2 years", 1 -> "1 year". Honest rounding only. */
    function yearsPhrase(years) {
        const value = Number(years);
        if (!Number.isFinite(value) || value <= 0) return '';
        const whole = Math.round(value);
        const unit = n => `${n} year${n === 1 ? '' : 's'}`;
        if (Math.abs(value - whole) < 0.05) return unit(whole);
        const fraction = value - Math.floor(value);
        if (value < 1) return 'less than a year';
        if (fraction >= 0.7) return `nearly ${unit(Math.ceil(value))}`;
        if (fraction <= 0.4) return `over ${unit(Math.floor(value))}`;
        return Math.floor(value) === 1 ? 'about a year and a half' : `about ${Math.floor(value)} and a half years`;
    }

    function listPhrase(items) {
        const list = items.filter(Boolean);
        if (list.length <= 1) return list[0] || '';
        return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
    }

    function hash(text) {
        let h = 0;
        for (const char of String(text)) h = (h * 31 + char.charCodeAt(0)) >>> 0;
        return h;
    }

    /** Skills the post mentions, from the user's own list (never adds new ones). */
    function matchingSkills(profileSkills = [], postText = '') {
        const text = String(postText).toLowerCase();
        return profileSkills.filter(skill => {
            const escaped = String(skill).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return escaped && new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text);
        });
    }

    /**
     * @returns {{ subject: string, body: string }}
     * post: { title, company, text }, recruiterName optional.
     */
    function composeEmail({ profile, post, recruiterName = '' }) {
        const name = String(profile.fullName || '').trim();
        const firstName = name.split(/\s+/)[0] || name;
        const role = profile.currentRole || 'professional';
        const years = yearsPhrase(profile.totalExperienceYears);
        const title = post.title || 'open';
        const atCompany = post.company ? ` at ${post.company}` : '';
        const variant = hash(`${post.title}|${post.company}|${name}`) % 3;

        const fromPost = matchingSkills(profile.skills || [], post.text);
        const skills = listPhrase([...new Set(fromPost.length ? fromPost : (profile.skills || []))].slice(0, 3));
        const greeting = recruiterName ? `Hi ${String(recruiterName).trim().split(/\s+/)[0]},` : 'Hello,';

        const opening = [
            `I saw your post about the ${title} opening${atCompany} and wanted to reach out directly.`,
            `I came across your post about the ${title} role${atCompany}, and I'd like to be considered for it.`,
            `Your post about the ${title} position${atCompany} caught my eye, so I'm writing to apply.`
        ][variant];

        let experience;
        if (years && skills) {
            experience = [
                `I've been working as a ${role} for ${years} now, mostly hands-on with ${skills}.`,
                `I've spent ${years} working as a ${role}, and most of my day-to-day work is in ${skills}.`,
                `I'm a ${role} with ${years} of hands-on experience, mainly working with ${skills}.`
            ][variant];
        } else if (years) {
            experience = `I've been working as a ${role} for ${years} now.`;
        } else if (skills) {
            experience = `I'm a ${role}, working mainly with ${skills}.`;
        } else {
            experience = `I'm a ${role}.`;
        }

        const fit = [
            'From what you\'ve described, it looks like a good match for the work I do, and I\'d be glad to talk about it.',
            'The role lines up well with what I work on, and I\'d really like the chance to discuss it with you.',
            'I think I\'d be a good fit and would be happy to walk you through my work.'
        ][variant];

        const days = profile.noticePeriodDays;
        const notice = days === '' || days === null || days === undefined || !Number.isFinite(Number(days))
            ? ''
            : (Number(days) === 0 ? ' I can join immediately.' : ` I can join within ${Number(days)} days.`);

        const closing = [
            `I've attached my CV for your reference.${notice} Happy to share anything else you need.`,
            `My CV is attached.${notice} Please let me know if a quick call would help.`,
            `I've attached my resume.${notice} Looking forward to hearing from you.`
        ][variant];

        const links = [profile.linkedin, profile.portfolio || profile.github].filter(Boolean);
        const signOff = ['Thanks,', 'Best regards,', 'Thank you,'][variant];
        const subjectTitle = post.title || 'Job application';
        const subject = [
            `Application for ${subjectTitle} – ${name}`,
            `${subjectTitle} role – ${name}`,
            `Interested in the ${subjectTitle} position – ${firstName}`
        ][variant];

        const body = [greeting, '', opening, '', `${experience} ${fit}`, '', closing, '', signOff, name, profile.phone, ...links]
            .filter(line => line !== undefined && line !== null && line !== false)
            .join('\n')
            .replace(/\n{3,}/g, '\n\n');

        return { subject, body };
    }

    const EMAIL_ONLY = /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]{2,}$/;

    /**
     * The Google account Gmail should open in, from the profile: the "Gmail account
     * to send from" field if filled (may be a Google Workspace address), otherwise the
     * profile email when it is a Gmail address. '' = Chrome's default Google account.
     */
    function sendingAccount(profile = {}) {
        const chosen = String(profile.gmailAccount || '').trim().toLowerCase();
        if (EMAIL_ONLY.test(chosen)) return chosen;
        const email = String(profile.email || '').trim().toLowerCase();
        return EMAIL_ONLY.test(email) && /@(gmail|googlemail)\.com$/.test(email) ? email : '';
    }

    /** Gmail's compose window, pre-filled, in the user's own account. The user presses Send. */
    function gmailComposeUrl({ to, subject, body, from = '' }) {
        const params = new URLSearchParams();
        // authuser picks which logged-in Google account Gmail opens (the "From").
        if (from) params.set('authuser', from);
        for (const [key, value] of Object.entries({ view: 'cm', fs: '1', to: to || '', su: subject, body })) params.set(key, value);
        return `https://mail.google.com/mail/?${params.toString()}`;
    }

    function mailtoUrl({ to, subject, body }) {
        return `mailto:${encodeURIComponent(to || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    }

    global.ApplyCompose = { parsePost, extractEmails, composeEmail, yearsPhrase, listPhrase, matchingSkills, gmailComposeUrl, mailtoUrl, sendingAccount };
})(globalThis);
