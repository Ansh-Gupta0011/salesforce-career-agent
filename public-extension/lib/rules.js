/*
 * Apply Assistant — field rules (pure functions, no DOM, no network).
 * Maps a form field's label to a fact from the user's own profile.
 * Defines globalThis.CareerAgentRules (same shape the autofill script expects).
 *
 * Principle: fill only what the user wrote in their profile. Sensitive or
 * unanswerable questions (passwords, ID numbers, date of birth, gender…)
 * are never filled; required ones are listed for the user instead.
 */
(function defineRules(global) {
    'use strict';

    const norm = text => String(text || '')
        .toLowerCase()
        .replace(/[*:?()[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // Never filled, whatever the profile says.
    const NEVER = /password|captcha|otp|verification code|date of birth|\bdob\b|gender|sex\b|nationality|religion|caste|marital|disabilit|veteran|aadhaa?r|\bpan\b|passport|ssn|social security|national id|bank|account number|ifsc|referr|how did you (hear|find)|salary slip|country code|signature/;

    const escapeRe = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    function experienceKey(text, profile = {}) {
        if (!/\b(years?|yrs?|experience)\b/.test(text)) return null;
        if (/notice|gap|break|graduat|passing/.test(text)) return null;

        const subject = (text.match(/\b(?:with|in|using|on|of working with)\s+([a-z0-9 .#+/-]{2,40})$/) || [])[1] || '';
        const cleanSubject = subject.replace(/\b(the|a|an|work|professional|total|overall|relevant|experience|years?)\b/g, '').trim();
        const field = norm(profile.primaryField);

        if (field && new RegExp(`\\b${escapeRe(field)}\\b`).test(text)) return 'relevantYears';
        if (!cleanSubject || /^(it|software|industry|the industry)$/.test(cleanSubject)) {
            if (/relevant/.test(text) && !/total|overall/.test(text)) return 'relevantYears';
            return 'totalYears';
        }
        return 'skillYears'; // years with one specific tool: never guessed
    }

    function classifyField(label, { tag = 'input', profile = {} } = {}) {
        const text = norm(label);
        if (!text || NEVER.test(text)) return null;

        if (/linkedin/.test(text)) return 'linkedin';
        if (/github/.test(text)) return 'github';
        if (/portfolio|personal (website|site)|^website$|your website/.test(text)) return 'portfolio';
        if (/e-?mail/.test(text)) return 'email';
        if (/\b(phone|mobile|contact (no|number)|whatsapp|cell)\b/.test(text)) return 'phone';
        if (/first name|given name|forename/.test(text)) return 'firstName';
        if (/last name|surname|family name/.test(text)) return 'lastName';
        if (/middle name/.test(text)) return null;
        if (/(full |your |candidate )name|^name$/.test(text) && !/company|employer|reference|school|college|university|manager/.test(text)) return 'fullName';
        if (/current (ctc|salary|compensation|package)/.test(text)) return 'currentCtc';
        if (/expected (ctc|salary|compensation|package)|salary expectation|desired salary/.test(text)) return 'expectedCtc';
        if (/notice period|joining (time|period)|when can you (join|start)|availability to join/.test(text)) return 'noticePeriod';
        if (/current (company|employer|organi[sz]ation)|^company name$|present employer/.test(text)) return 'currentCompany';

        const experience = experienceKey(text, profile);
        if (experience) return experience;

        if (/pin ?code|postal code|zip/.test(text)) return 'pincode';
        if (/^state$|state \/ province|^province$|current state/.test(text)) return 'state';
        if (/^country$|country of residence|current country/.test(text)) return 'country';
        if (/current (city|location)|^city$|^location$|preferred location|where are you (currently )?(based|located)|current address city/.test(text)) return 'city';
        if (/highest (qualification|education|degree)|^qualification$|^education$|^degree$/.test(text)) return 'qualification';
        if (/current (job )?(title|designation|role)|^designation$|^headline$|^job title$/.test(text)) return 'currentRole';
        if (/key skills|^skills$|technical skills|skill set/.test(text)) return 'skills';
        if (tag === 'textarea' && /cover letter|message|why (are you|do you|should we)|about (yourself|you)|summary|additional information|introduce yourself/.test(text)) return 'coverNote';
        return null;
    }

    function formatYears(years, { integer = false } = {}) {
        if (years === null || years === undefined || years === '') return null;
        const value = Number(years);
        if (!Number.isFinite(value)) return null;
        if (integer) return String(Math.round(value));
        return String(Math.round(value * 10) / 10);
    }

    function money(lpa, type, text) {
        const value = Number(lpa);
        if (!Number.isFinite(value) || value <= 0) return null;
        if (type.startsWith('number')) return /lakh|lpa|lac/.test(text) ? String(value) : String(Math.round(value * 100000));
        return `${value} LPA`;
    }

    function valueFor(key, profile, { type = 'text', label = '' } = {}) {
        const integer = type === 'number-int';
        const text = norm(label);
        const [first, ...rest] = String(profile.fullName || '').trim().split(/\s+/);

        switch (key) {
            case 'email': return profile.email || null;
            case 'phone': {
                const digits = String(profile.phone || '').replace(/\D/g, '');
                if (!digits) return null;
                return digits.length >= 10 ? digits.slice(-10) : digits;
            }
            case 'firstName': return first || null;
            case 'lastName': return rest.join(' ') || null;
            case 'fullName': return profile.fullName || null;
            case 'city': return profile.city || null;
            case 'state': return profile.state || null;
            case 'country': return profile.country || null;
            case 'pincode': return profile.pincode || null;
            case 'qualification': return profile.qualification || null;
            case 'currentRole': return profile.currentRole || null;
            case 'currentCompany': return profile.currentCompany || null;
            case 'linkedin': return profile.linkedin || null;
            case 'github': return profile.github || null;
            case 'portfolio': return profile.portfolio || null;
            case 'skills': return profile.skills?.length ? profile.skills.join(', ') : null;
            case 'coverNote': return profile.coverNote || null;
            case 'totalYears': return formatYears(profile.totalExperienceYears, { integer });
            case 'relevantYears': return formatYears(profile.relevantExperienceYears ?? profile.totalExperienceYears, { integer });
            case 'currentCtc': return money(profile.currentCtcLpa, type, text);
            case 'expectedCtc': return money(profile.expectedCtcLpa, type, text);
            case 'noticePeriod': {
                const days = profile.noticePeriodDays;
                if (days === null || days === undefined || days === '') return null;
                return type.startsWith('number') ? String(days) : (Number(days) === 0 ? 'Immediate' : `${days} days`);
            }
            default: return null;
        }
    }

    /** Numbers mentioned in an option ("1 Month" -> 30 days for notice, "2-3 years" -> [2,3]). */
    function optionRange(text, key) {
        const t = norm(text);
        const numbers = (t.match(/\d+(\.\d+)?/g) || []).map(Number);
        if (key === 'noticePeriod') {
            if (/immediate|serving/.test(t) && !numbers.length) return [0, 0];
            const factor = /month/.test(t) ? 30 : /week/.test(t) ? 7 : 1;
            if (!numbers.length) return null;
            const values = numbers.map(n => n * factor);
            if (/less than|or less|upto|up to|within/.test(t)) return [0, values[0]];
            if (/more than|\+|above/.test(t)) return [values[0], Infinity];
            return values.length > 1 ? [values[0], values[1]] : [values[0], values[0]];
        }
        if (!numbers.length) return /fresher|no experience/.test(t) ? [0, 0] : null;
        if (/less than|<|below/.test(t)) return [0, numbers[0] - 0.01];
        if (/more than|\+|above/.test(t)) return [numbers[0], Infinity];
        return numbers.length > 1 ? [numbers[0], numbers[1]] : [numbers[0], numbers[0]];
    }

    function pickOption(options, key, rawValue, profile = {}) {
        const usable = options.map((option, index) => ({ ...option, index, text: norm(option.text) }))
            .filter(option => option.text && !/^(select|choose|--|please select)/.test(option.text));

        if (['totalYears', 'relevantYears', 'noticePeriod'].includes(key)) {
            const value = key === 'noticePeriod' ? Number(profile.noticePeriodDays) : Number(rawValue);
            if (!Number.isFinite(value)) return -1;
            const target = key === 'noticePeriod' ? value : Math.round(value * 10) / 10;
            const hit = usable.find(option => {
                const range = optionRange(option.text, key);
                return range && target >= range[0] && target <= range[1];
            }) || usable.find(option => {
                const range = optionRange(option.text, key);
                return range && range[0] === range[1] && Math.round(target) === range[0];
            });
            return hit ? hit.index : -1;
        }

        const wanted = norm(rawValue);
        if (!wanted) return -1;
        const exact = usable.find(option => option.text === wanted);
        if (exact) return exact.index;
        const partial = usable.find(option => option.text.includes(wanted) || (wanted.length > 3 && wanted.includes(option.text)));
        if (partial) return partial.index;
        if (key === 'qualification' && /mca|m\.?tech|msc|m\.?sc|mba|master|m\.?e\b|m\.?com/.test(wanted)) {
            const masters = usable.find(option => /post ?graduat|master|pg\b/.test(option.text));
            if (masters) return masters.index;
        }
        if (key === 'qualification' && /b\.?tech|bca|b\.?sc|bsc|b\.?e\b|b\.?com|bachelor|ba\b/.test(wanted)) {
            const bachelors = usable.find(option => /graduat|bachelor|ug\b/.test(option.text) && !/post/.test(option.text));
            if (bachelors) return bachelors.index;
        }
        return -1;
    }

    function isResumeInput(label) {
        return /resume|cv\b|curriculum|upload (your )?(resume|cv)/.test(norm(label));
    }

    global.CareerAgentRules = { norm, classifyField, valueFor, pickOption, optionRange, isResumeInput };
})(globalThis);
