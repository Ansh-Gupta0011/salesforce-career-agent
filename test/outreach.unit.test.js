import test from 'node:test';
import assert from 'node:assert/strict';

import { buildRawEmail } from '../src/outreach/mime.js';
import { composeApplication, composeFollowUp, profileProblems, validateEmail } from '../src/outreach/compose.js';
import { inSendWindow, randomGapMs, zonedParts } from '../src/outreach/time.js';
import { isPathAllowed, parseRobots } from '../src/services/contacts/robots.js';
import { companyDomainFor, registrableDomain } from '../src/services/contacts/domain.js';
import { classifyMessage } from '../src/services/outreach/replySync.js';
import { baselineContext } from '../src/services/analysis/candidateContext.js';

const { skills } = baselineContext();
const candidate = { ...baselineContext().candidate, fullName: 'Test Candidate', phone: '+91 90000 00000', noticePeriodDays: 30 };
const job = { title: 'Salesforce Developer', company: 'Acme Tech', source: 'Naukri (Gmail alert)', jobUrl: 'https://acme.in/jobs/1' };

const decode = raw => Buffer.from(raw, 'base64url').toString('utf8');
const decodeWord = header => header.replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b64) => Buffer.from(b64, 'base64').toString('utf8'));

// ---------- MIME ----------

test('MIME: headers, UTF-8 subject, text part and PDF attachment', () => {
    const pdf = Buffer.from('%PDF-1.4 test');
    const raw = buildRawEmail({
        from: { name: 'Test Candidate', email: 'me@gmail.com' },
        to: { email: 'hr@acme.in' },
        subject: 'Application – ₹ test',
        text: 'Hello HR',
        attachment: { fileName: 'My CV.pdf', content: pdf }
    });
    const message = decode(raw);

    assert.match(message, /^From: =\?UTF-8\?B\?.+\?= <me@gmail\.com>/m);
    assert.match(message, /^To: hr@acme\.in$/m);
    assert.equal(decodeWord(message.match(/^Subject: (.+)$/m)[1]), 'Application – ₹ test');
    assert.match(message, /Content-Type: multipart\/mixed; boundary=/);
    assert.match(message, /Content-Disposition: attachment; filename="My CV.pdf"/);
    assert.ok(message.includes(pdf.toString('base64')));
    assert.ok(message.includes(Buffer.from('Hello HR').toString('base64')));
});

test('MIME: follow-up threading headers', () => {
    const message = decode(buildRawEmail({
        from: { email: 'me@gmail.com' }, to: { email: 'hr@acme.in' }, subject: 'Re: x', text: 'hi',
        inReplyTo: '<abc@mail.gmail.com>', references: '<abc@mail.gmail.com>'
    }));
    assert.match(message, /^In-Reply-To: <abc@mail\.gmail\.com>$/m);
    assert.match(message, /^References: <abc@mail\.gmail\.com>$/m);
});

test('MIME: header injection and bad addresses are rejected', () => {
    const base = { from: { email: 'me@gmail.com' }, to: { email: 'hr@acme.in' }, subject: 'ok', text: 'x' };
    assert.throws(() => buildRawEmail({ ...base, subject: 'hi\r\nBcc: everyone@x.com' }), /line breaks/);
    assert.throws(() => buildRawEmail({ ...base, to: { email: 'hr@acme.in\nBcc: x@y.z' } }), /line breaks/);
    assert.throws(() => buildRawEmail({ ...base, to: { email: 'not-an-email' } }), /Invalid email/);
});

// ---------- compose + validate ----------

test('compose: natural wording, only profile facts, passes validation', () => {
    const email = composeApplication({ job, candidate, matchedSkills: ['Apex', 'Lightning Web Components', 'SOQL'] });

    assert.match(email.subject, /Salesforce Developer/);
    assert.match(email.subject, /Test/);
    assert.match(email.text, /^Hello,\n\n/, 'no stiff "Dear Hiring Team"');
    assert.match(email.text, /Naukri/);
    assert.match(email.text, /nearly 2 years/, '1.8 years written the way people say it');
    assert.match(email.text, /Apex, LWC and SOQL/, 'skills named the way developers write them');
    assert.match(email.text, /within 30 days/);
    assert.match(email.text, /Test Candidate\n\+91 90000 00000$/);
    assert.doesNotMatch(email.text, /Dear Hiring Team|I am writing to express|hereby|esteemed/);

    const result = validateEmail(email, { candidate, skills });
    assert.deepEqual(result.problems, []);
});

test('compose: three wordings rotate by job, each stays the same for its job and passes the checker', () => {
    const subjects = new Set();
    const openings = new Set();
    for (let i = 0; i < 12; i++) {
        const variedJob = { ...job, _id: `job-${i}`, company: `Company ${i}` };
        const email = composeApplication({ job: variedJob, candidate, matchedSkills: ['Apex', 'Lightning Web Components'] });
        assert.deepEqual(composeApplication({ job: variedJob, candidate, matchedSkills: ['Apex', 'Lightning Web Components'] }), email, 'stable per job');
        assert.deepEqual(validateEmail(email, { candidate, skills, job: variedJob }).problems, []);
        subjects.add(email.subject.replace(/Company \d+/, ''));
        openings.add(email.text.split('\n')[2].replace(/Company \d+/, '').slice(0, 25));
    }
    assert.equal(openings.size, 3, 'all three wordings used');
});

test('compose: hiring-post wording, recruiter greeting, unknown company left out', () => {
    const post = { title: 'Salesforce Developer', company: 'Unknown company', source: 'LinkedIn post', _id: 'p1' };
    const email = composeApplication({ job: post, candidate, matchedSkills: ['Apex'], recruiterName: 'Priya Sharma' });
    assert.match(email.text, /^Hi Priya,/);
    assert.match(email.text, /LinkedIn post/);
    assert.doesNotMatch(email.text, /Unknown company/);
    assert.deepEqual(validateEmail(email, { candidate, skills, job: post }).problems, []);
});

test('compose: with no matched skills it falls back to the profile skills, never certifications', () => {
    const email = composeApplication({ job, candidate, matchedSkills: [], profileSkills: ['Salesforce Platform', 'Apex', 'Lightning Web Components', 'SOQL'] });
    assert.match(email.text, /Apex, LWC and SOQL/);
});

test('validator: natural rounding allowed, real exaggeration refused', () => {
    const say = text => validateEmail({ subject: 'Hi', text }, { candidate, skills }).passed;
    assert.equal(say('I have nearly 2 years of experience.'), true);
    assert.equal(say('I have 1.8 years of experience.'), true);
    assert.equal(say('I have about 2 years of experience.'), true);
    assert.equal(say('I have nearly 3 years of experience.'), false);
    assert.equal(say('I have over 2 years of experience.'), false, '1.8 is not over 2');
    assert.equal(say('I have 2 years of experience.'), false, 'a flat 2 overstates 1.8');
});

test('validator blocks invented skills, wrong experience, placeholders and spam', () => {
    const invented = validateEmail({ subject: 'Hi', text: 'I am an expert in Marketing Cloud and MuleSoft.' }, { candidate, skills });
    assert.equal(invented.passed, false);
    assert.deepEqual(invented.unsupportedClaims.sort(), ['Marketing Cloud', 'MuleSoft']);

    assert.equal(validateEmail({ subject: 'Hi', text: 'I have 5 years of experience.' }, { candidate, skills }).passed, false);
    assert.equal(validateEmail({ subject: 'Hi', text: 'Regards, undefined' }, { candidate, skills }).passed, false);
    assert.equal(validateEmail({ subject: 'URGENT', text: 'Act now!!!' }, { candidate, skills }).passed, false);
    assert.equal(validateEmail({ subject: 'Hi', text: 'I am 100% sure.' }, { candidate, skills }).passed, false);
});

test('validator: the job title itself is not a skill claim', () => {
    const mcJob = { ...job, title: 'Marketing Cloud Developer' };
    const email = composeApplication({ job: mcJob, candidate, matchedSkills: ['Apex'] });
    assert.deepEqual(validateEmail(email, { candidate, skills, job: mcJob }).problems, []);
    // ...but claiming it in the body is still caught.
    const claimed = { ...email, text: `${email.text}\nI also have Marketing Cloud experience.` };
    assert.equal(validateEmail(claimed, { candidate, skills, job: mcJob }).passed, false);
});

test('compose: skills from a corrupted job record are still caught by the validator', () => {
    const email = composeApplication({ job, candidate, matchedSkills: ['Apex', 'Marketing Cloud'] });
    assert.equal(validateEmail(email, { candidate, skills }).passed, false);
});

test('profileProblems lists what is missing before sending', () => {
    assert.equal(profileProblems(candidate).length, 0);
    assert.equal(profileProblems({ totalExperienceYears: 2 }).length, 2);
});

test('follow-up keeps the subject thread', () => {
    const followUp = composeFollowUp({ original: { subject: 'Application for X', sentAt: '2026-11-02T06:00:00Z' }, candidate, job });
    assert.equal(followUp.subject, 'Re: Application for X');
    assert.match(followUp.text, /Just following up on my application for the Salesforce Developer role at Acme Tech/);
});

// ---------- time ----------

test('send window and day key use India time', () => {
    const elevenIst = new Date('2026-11-16T05:30:00Z');
    const fourPmIst = new Date('2026-11-16T10:30:00Z');
    assert.equal(inSendWindow(elevenIst, '10:00-13:00', 'Asia/Kolkata'), true);
    assert.equal(inSendWindow(fourPmIst, '10:00-13:00', 'Asia/Kolkata'), false);
    // 20:00 UTC on the 16th is already the 17th in India.
    assert.equal(zonedParts(new Date('2026-11-16T20:00:00Z'), 'Asia/Kolkata').dayKey, '2026-11-17');
});

test('random gap stays in the configured range', () => {
    assert.equal(randomGapMs('3-8', () => 0), 3 * 60000);
    assert.equal(randomGapMs('3-8', () => 1), 8 * 60000);
});

// ---------- robots / domain ----------

test('robots.txt: longest matching rule wins; other agents ignored', () => {
    const rules = parseRobots('User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /careers\nAllow: /careers/open\n');
    assert.equal(isPathAllowed(rules, '/contact'), true);
    assert.equal(isPathAllowed(rules, '/careers'), false);
    assert.equal(isPathAllowed(rules, '/careers/open'), true);
    assert.equal(isPathAllowed(parseRobots('User-agent: *\nDisallow:'), '/careers'), true);
});

test('company domain: own site yes, job boards and free mail no', () => {
    assert.equal(registrableDomain('www.careers.acme.co.in'), 'acme.co.in');
    assert.equal(companyDomainFor({ jobUrl: 'https://careers.acme.io/jobs/1' }), 'acme.io');
    assert.equal(companyDomainFor({ jobUrl: 'https://www.linkedin.com/jobs/view/1/' }), null);
    assert.equal(companyDomainFor({ jobUrl: 'https://boards.greenhouse.io/acme/jobs/1' }), null);
    assert.equal(companyDomainFor({ jobUrl: 'https://www.naukri.com/job-listings-x-1', contactEmails: ['hr@beta.in'] }), 'beta.in');
    assert.equal(companyDomainFor({ jobUrl: 'https://www.naukri.com/x', contactEmails: ['recruiter@gmail.com'] }), null);
});

// ---------- reply classification ----------

test('reply classification', () => {
    assert.equal(classifyMessage({ from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification (Failure)' }), 'bounce');
    assert.equal(classifyMessage({ from: 'hr@acme.in', subject: 'Automatic reply: Application' }), 'auto_reply');
    assert.equal(classifyMessage({ from: 'hr@acme.in', subject: 'Re: Application', autoSubmitted: 'auto-replied' }), 'auto_reply');
    assert.equal(classifyMessage({ from: 'hr@acme.in', subject: 'Re: Application', snippet: 'Please share your availability for a technical interview on Monday' }), 'interview');
    assert.equal(classifyMessage({ from: 'hr@acme.in', subject: 'Re: Application', snippet: 'We regret to inform you that we are moving ahead with other candidates' }), 'rejection');
    assert.equal(classifyMessage({ from: 'hr@acme.in', subject: 'Re: Application', snippet: 'Kindly share your current CTC and notice period' }), 'more_info');
    assert.equal(classifyMessage({ from: 'hr@acme.in', subject: 'Re: Application', snippet: 'Thanks, noted.' }), 'other');
});
