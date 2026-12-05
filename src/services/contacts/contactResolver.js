import dnsPromises from 'node:dns/promises';
import * as cheerio from 'cheerio';
import { HRContact } from '../../models/index.js';
import { extractContactEmails } from '../../collectors/normalize.js';
import { companyDomainFor, isFreeMailDomain, registrableDomain } from './domain.js';
import { isPathAllowed, parseRobots } from './robots.js';

/*
 * HR Contact Resolver — tiers, in order:
 *
 *   1. job_description  email printed in the posting           -> auto-send OK
 *   2. careers_page     role address on the company's own       -> auto-send OK
 *                       careers/contact page (robots.txt respected)
 *   3. hunter           Hunter.io GENERIC address, confidence   -> auto-send OK
 *                       >= 80 and verifier status "valid"          (HRContact rule)
 *   4. pattern          careers@/hr@/jobs@... only if the domain -> DRAFT ONLY
 *                       has MX records AND a verifier says "valid"
 *
 * Personal (named) addresses are never collected. Paid lookups (tiers 3–4)
 * are skipped in dry runs and capped per run.
 */

const ROLE_PREFIX = /^(hr|careers?|jobs?|recruit(ment|ing|er|ers)?|talent|hiring|people|resumes?|cv|apply|work|joinus|join)([._-]?[a-z0-9]+)?@/i;
const PATTERN_GUESSES = ['careers', 'hr', 'jobs', 'recruitment', 'talent'];
const PAGE_PATHS = ['/careers', '/contact', '/contact-us'];
const RECHECK_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

const sameDomain = (email, domain) => {
    const host = email.split('@')[1] || '';
    return registrableDomain(host) === domain;
};

export function createContactResolver({ http, env, dns = dnsPromises, now = () => new Date() }) {
    let paidLookups = 0;
    const budget = env.CONTACT_LOOKUPS_PER_RUN ?? 5;

    async function verify(email) {
        if (env.HUNTER_API_KEY) {
            const data = await http.get('https://api.hunter.io/v2/email-verifier', {
                params: { email, api_key: env.HUNTER_API_KEY }
            });
            return { status: data?.data?.status === 'valid' ? 'valid' : (data?.data?.status || 'unknown'), provider: 'hunter' };
        }

        if (env.ZEROBOUNCE_API_KEY) {
            const data = await http.get('https://api.zerobounce.net/v2/validate', {
                params: { email, api_key: env.ZEROBOUNCE_API_KEY }
            });
            const status = String(data?.status || 'unknown').toLowerCase();
            return { status: status === 'valid' ? 'valid' : status === 'catch-all' ? 'accept_all' : status === 'invalid' ? 'invalid' : 'unknown', provider: 'zerobounce' };
        }

        return null;
    }

    async function hasMx(domain) {
        try {
            const records = await dns.resolveMx(domain);
            return records.length > 0;
        } catch {
            return false;
        }
    }

    async function fromCareersPage(domain) {
        const base = `https://${domain}`;
        let rules;

        try {
            const robots = await http.get(`${base}/robots.txt`, { headers: { Accept: 'text/plain' }, responseType: 'text', timeout: 10000 });
            rules = parseRobots(typeof robots === 'string' ? robots : '');
        } catch (error) {
            // 404 means "no restrictions"; anything else (unreachable, 5xx) means skip.
            if (error.status !== 404) return [];
            rules = [];
        }

        const found = [];

        for (const path of PAGE_PATHS) {
            if (!isPathAllowed(rules, path)) continue;
            try {
                const html = await http.get(`${base}${path}`, { headers: { Accept: 'text/html' }, responseType: 'text', timeout: 10000 });
                const $ = cheerio.load(typeof html === 'string' ? html : '');
                const mailtos = $('a[href^="mailto:"]').toArray().map(a => String($(a).attr('href')).slice(7).split('?')[0]);
                const emails = [...new Set([...mailtos, ...extractContactEmails($.root().text())].map(email => email.toLowerCase().trim()))];

                for (const email of emails) {
                    if (sameDomain(email, domain) && ROLE_PREFIX.test(email)) found.push({ email, sourceUrl: `${base}${path}` });
                }
                if (found.length) break;
            } catch {
                // page missing: try the next one
            }
        }

        return found;
    }

    async function fromHunter(domain) {
        const data = await http.get('https://api.hunter.io/v2/domain-search', {
            params: { domain, type: 'generic', limit: 10, api_key: env.HUNTER_API_KEY }
        });

        return (data?.data?.emails || [])
            .filter(item => item.type === 'generic' && (item.confidence ?? 0) >= 80 && ROLE_PREFIX.test(item.value || ''))
            .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
            .map(item => ({ email: item.value.toLowerCase(), confidence: item.confidence }));
    }

    async function save(contact, dryRun) {
        if (dryRun) return new HRContact(contact);

        return HRContact.findOneAndUpdate(
            { email: contact.email },
            { $set: contact },
            { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
        );
    }

    /**
     * @returns {{ contact: HRContact|null, tier: string|null, tried: string[], reason?: string, cached?: boolean }}
     */
    async function resolve(job, { dryRun = true, allowPaid = true } = {}) {
        const tried = [];
        const domain = companyDomainFor(job);
        const base = { companyName: job.company, domain: domain || 'unknown' };

        // Tier 1: email in the posting (free, strongest signal).
        tried.push('job_description');
        const jdEmail = (job.contactEmails || []).find(email => !isFreeMailDomain(email.split('@')[1] || '')) || (job.contactEmails || [])[0];
        if (jdEmail) {
            const existing = await HRContact.findOne({ email: jdEmail });
            if (existing?.doNotContact) return { contact: null, tier: null, tried, reason: `${jdEmail} is marked do-not-contact` };
            const contact = existing || await save({ ...base, domain: registrableDomain(jdEmail.split('@')[1]), email: jdEmail, source: 'job_description', sourceUrl: job.jobUrl, isRoleAddress: ROLE_PREFIX.test(jdEmail) }, dryRun);
            return { contact, tier: 'job_description', tried };
        }

        if (!domain) return { contact: null, tier: null, tried, reason: 'Company website domain unknown' };

        // Reuse a known good contact for this domain, best tier first.
        const TIER_RANK = { job_description: 0, careers_page: 1, manual: 2, hunter: 3, pattern: 4 };
        const known = (await HRContact.find({ domain, doNotContact: false, bounceCount: 0 }))
            .sort((a, b) => TIER_RANK[a.source] - TIER_RANK[b.source])[0];
        if (known) return { contact: known, tier: known.source, tried, cached: true };

        // Don't repeat a failed lookup for two weeks.
        const last = job.contactResolution;
        if (last?.status === 'none' && last.checkedAt && now() - new Date(last.checkedAt) < RECHECK_AFTER_MS) {
            return { contact: null, tier: null, tried: last.tried || [], reason: 'No contact found recently (rechecked every 14 days)', cached: true };
        }

        // Tier 2: company careers / contact page.
        tried.push('careers_page');
        const page = await fromCareersPage(domain);
        if (page.length) {
            const contact = await save({ ...base, email: page[0].email, source: 'careers_page', sourceUrl: page[0].sourceUrl, isRoleAddress: true }, dryRun);
            return { contact, tier: 'careers_page', tried };
        }

        if (dryRun || !allowPaid) return { contact: null, tier: null, tried, reason: 'Paid lookups skipped (dry run)' };
        if (paidLookups >= budget) return { contact: null, tier: null, tried, reason: `Lookup budget (${budget}/run) used up` };

        // Tier 3: Hunter generic addresses, verified.
        if (env.HUNTER_API_KEY) {
            tried.push('hunter');
            paidLookups++;
            for (const candidate of (await fromHunter(domain)).slice(0, 2)) {
                const verification = await verify(candidate.email);
                if (verification?.status === 'valid') {
                    const contact = await save({
                        ...base, email: candidate.email, source: 'hunter', sourceConfidence: candidate.confidence, isRoleAddress: true,
                        verification: { ...verification, checkedAt: now() }
                    }, dryRun);
                    return { contact, tier: 'hunter', tried };
                }
            }
        }

        // Tier 4: common role addresses — only with MX + a "valid" verification. Draft-only.
        if (env.HUNTER_API_KEY || env.ZEROBOUNCE_API_KEY) {
            tried.push('pattern');
            if (await hasMx(domain)) {
                for (const prefix of PATTERN_GUESSES.slice(0, 3)) {
                    const email = `${prefix}@${domain}`;
                    paidLookups++;
                    const verification = await verify(email);
                    if (verification?.status === 'valid') {
                        const contact = await save({
                            ...base, email, source: 'pattern', isRoleAddress: true,
                            verification: { ...verification, checkedAt: now() }
                        }, dryRun);
                        return { contact, tier: 'pattern', tried };
                    }
                    if (paidLookups >= budget) break;
                }
            }
        }

        return { contact: null, tier: null, tried, reason: 'No verified HR address found' };
    }

    return { resolve, stats: () => ({ paidLookups, budget }) };
}
