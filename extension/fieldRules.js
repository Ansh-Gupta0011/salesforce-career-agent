/*
 * Career Agent — field rules (pure functions, no DOM).
 * Loaded as a classic script into the page's isolated extension world,
 * and by the Node tests via vm. Defines globalThis.CareerAgentRules.
 *
 * Principle: only fill what the profile actually states. Questions the
 * profile can't answer (current CTC, years with a specific tool, relocation,
 * LinkedIn URL...) return null and are reported to the user instead.
 */
(function defineRules(global) {
    'use strict';

    const norm = text => String(text || '')
        .toLowerCase()
        .replace(/[*:?()[\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // Fields we deliberately never fill (the profile doesn't hold the answer).
    const NEVER = /current (ctc|salary|compensation|package|employer|company)|password|captcha|otp|verification code|date of birth|dob|gender|nationality|aadhaar|pan\b|passport|linkedin|github|portfolio|website|url|referr|how did you (hear|find)|country code|salary slip|bank/;

    function experienceKey(text) {
        if (!/\b(years?|yrs?|experience)\b/.test(text)) return null;
        if (/notice|gap|break/.test(text)) return null;

        // "years of experience with/in/using X" -> skill-specific
        const subject = (text.match(/\b(?:with|in|using|on|of working with)\s+([a-z0-9 .#+/-]{2,40})$/) || [])[1] || '';
        const cleanSubject = subject.replace(/\b(the|a|an|work|professional|total|overall|relevant|experience|years?)\b/g, '').trim();

        if (/salesforce|sfdc|force\.com/.test(text)) return 'salesforceYears';
        if (!cleanSubject || /^(it|software|industry|the industry)$/.test(cleanSubject)) {
            if (/relevant/.test(text) && !/total|overall/.test(text)) return 'salesforceYears';
            return 'totalYears';
        }
        return 'skillYears'; // never guessed
    }

    function classifyField(label, { tag = 'input', type = 'text' } = {}) {
        const text = norm(label);
        if (!text) return null;
        if (NEVER.test(text)) return null;

        if (/e-?mail/.test(text)) return 'email';
        if (/\b(phone|mobile|contact (no|number)|whatsapp|cell)\b/.test(text)) return 'phone';
        if (/first name|given name|forename/.test(text)) return 'firstName';
        if (/last name|surname|family name/.test(text)) return 'lastName';
        if (/middle name/.test(text)) return null;
        if (/(full |your |candidate )name|^name$/.test(text) && !/company|employer|reference|school|college|university|manager/.test(text)) return 'fullName';
        if (/expected (ctc|salary|compensation|package)|salary expectation|desired salary/.test(text)) return 'expectedCtc';
        if (/notice period|joining (time|period)|when can you (join|start)|availability to join/.test(text)) return 'noticePeriod';

        const experience = experienceKey(text);
        if (experience) return experience;

        if (/current (city|location)|^city$|^location$|preferred location|where are you (currently )?(based|located)|current address city/.test(text)) return 'city';
        if (/highest (qualification|education|degree)|^qualification$|^education$|^degree$/.test(text)) return 'qualification';
        if (/current (job )?(title|designation|role)|^designation$|^headline$|^job title$/.test(text)) return 'currentRole';
        if (/key skills|^skills$|technical skills|skill set/.test(text)) return 'skills';
        if (tag === 'textarea' && /cover letter|message|why (are you|do you|should we)|about (yourself|you)|summary|additional information|introduce yourself/.test(text)) return 'coverNote';
        return null;
    }

    function formatYears(years, { integer = false } = {}) {
        const value = Number(years);
        if (!Number.isFinite(value)) return null;
        // Integer-only fields: round to nearest (1.8 -> 2, "approximately 2 years").
        if (integer) return String(Math.round(value));
        return String(Math.round(value * 10) / 10);
    }

    function valueFor(key, profile, { type = 'text', label = '' } = {}) {
        const integer = type === 'number-int';
        const text = norm(label);

        switch (key) {
            case 'email': return profile.email || null;
            case 'phone': {
                // Indian forms (and LinkedIn, which has its own country-code box) want the 10-digit number.
                const digits = String(profile.phone || '').replace(/\D/g, '');
                if (!digits) return null;
                return digits.length >= 10 ? digits.slice(-10) : digits;
            }
            case 'firstName': return profile.firstName || null;
            case 'lastName': return profile.lastName || null;
            case 'fullName': return profile.fullName || null;
            case 'city': return profile.city || null;
            case 'qualification': return profile.qualification || null;
            case 'currentRole': return profile.currentRole || null;
            case 'skills': return profile.skills?.length ? profile.skills.join(', ') : null;
            case 'coverNote': return profile.coverNote || null;
            case 'totalYears': return formatYears(profile.totalExperienceYears, { integer });
            case 'salesforceYears': return formatYears(profile.salesforceExperienceYears ?? profile.totalExperienceYears, { integer });
            case 'noticePeriod':
                if (profile.noticePeriodDays === null || profile.noticePeriodDays === undefined) return null;
                return type.startsWith('number') ? String(profile.noticePeriodDays) : `${profile.noticePeriodDays} days`;
            case 'expectedCtc': {
                const ctc = profile.expectedCtc;
                if (!ctc?.maxLpa) return null;
                if (type.startsWith('number')) {
                    // Lakhs if the label says so, otherwise full rupees per annum.
                    return /lakh|lpa|lac/.test(text) ? String(ctc.maxLpa) : String(Math.round(ctc.maxLpa * 100000));
                }
                return ctc.minLpa && ctc.minLpa !== ctc.maxLpa ? `${ctc.minLpa}-${ctc.maxLpa} LPA` : `${ctc.maxLpa} LPA`;
            }
            default: return null;
        }
    }

    /** Numbers mentioned in an option ("1 Month" -> [30] days for notice, "2-3 years" -> [2,3]). */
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

    /**
     * Choose the best <option> for a value. Returns the option index or -1.
     * options: [{ text, value }]
     */
    function pickOption(options, key, rawValue, profile = {}) {
        const usable = options.map((option, index) => ({ ...option, index, text: norm(option.text) }))
            .filter(option => option.text && !/^(select|choose|--|please select)/.test(option.text));

        if (['totalYears', 'salesforceYears', 'noticePeriod'].includes(key)) {
            const value = key === 'noticePeriod' ? Number(profile.noticePeriodDays) : Number(rawValue);
            if (!Number.isFinite(value)) return -1;
            // Exact-years options ("1 year", "2 years") use the rounded value.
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
        if (key === 'qualification' && /mca|m\.?tech|msc|m\.?sc|mba|master/.test(wanted)) {
            const masters = usable.find(option => /post ?graduat|master|pg\b/.test(option.text));
            if (masters) return masters.index;
        }
        return -1;
    }

    function isResumeInput(label) {
        return /resume|cv\b|curriculum|upload (your )?(resume|cv)/.test(norm(label));
    }

    global.CareerAgentRules = { norm, classifyField, valueFor, pickOption, optionRange, isResumeInput };
})(globalThis);
