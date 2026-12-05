import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// fieldRules.js is a classic browser script; load it the same way the extension does.
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../extension/fieldRules.js', import.meta.url), 'utf8'), context);
const { classifyField, valueFor, pickOption } = context.CareerAgentRules;

const profile = {
    fullName: 'Test Candidate', firstName: 'Test', lastName: 'Candidate', email: 'me@gmail.com',
    phone: '+91 98765 43210', city: 'Jaipur', currentRole: 'Salesforce Developer', qualification: 'MCA',
    totalExperienceYears: 1.8, salesforceExperienceYears: 1.8, expectedCtc: { minLpa: 5, maxLpa: 6 },
    noticePeriodDays: 30, skills: ['Apex', 'Lightning Web Components', 'SOQL'], coverNote: 'I am a Salesforce Developer…'
};

test('classifies common LinkedIn / Naukri / Indeed labels', () => {
    const cases = {
        'First name': 'firstName',
        'Last name*': 'lastName',
        'Email address': 'email',
        'Mobile phone number': 'phone',
        'Phone': 'phone',
        'City': 'city',
        'Current Location': 'city',
        'How many years of work experience do you have?': 'totalYears',
        'Total Experience (in years)': 'totalYears',
        'How many years of work experience do you have with Salesforce?': 'salesforceYears',
        'Relevant experience': 'salesforceYears',
        'Expected CTC (in Lakhs)': 'expectedCtc',
        'Notice Period': 'noticePeriod',
        'Highest Qualification': 'qualification',
        'Current Designation': 'currentRole',
        'Key Skills': 'skills'
    };
    for (const [label, expected] of Object.entries(cases)) {
        assert.equal(classifyField(label), expected, label);
    }
    assert.equal(classifyField('Why should we hire you?', { tag: 'textarea' }), 'coverNote');
    assert.equal(classifyField('Cover letter', { tag: 'textarea' }), 'coverNote');
});

test('never answers what the profile does not state', () => {
    for (const label of [
        'How many years of work experience do you have with Lightning Web Components?', // skill-specific
        'Current CTC', 'Current Company', 'LinkedIn Profile', 'Date of birth', 'Password',
        'Are you willing to relocate?', 'Company name', 'Referral code'
    ]) {
        const key = classifyField(label);
        assert.ok(key === null || key === 'skillYears', `${label} -> ${key}`);
        assert.equal(valueFor(key, profile), null, label);
    }
});

test('values: phone as 10 digits, years rounded only for integer fields, CTC units follow the label', () => {
    assert.equal(valueFor('phone', profile), '9876543210');
    assert.equal(valueFor('totalYears', profile, { type: 'text' }), '1.8');
    assert.equal(valueFor('totalYears', profile, { type: 'number-int' }), '2');
    assert.equal(valueFor('expectedCtc', profile, { type: 'number-int', label: 'Expected CTC (in Lakhs)' }), '6');
    assert.equal(valueFor('expectedCtc', profile, { type: 'number-int', label: 'Expected salary (INR per annum)' }), '600000');
    assert.equal(valueFor('expectedCtc', profile, { type: 'text' }), '5-6 LPA');
    assert.equal(valueFor('noticePeriod', profile, { type: 'text' }), '30 days');
    assert.equal(valueFor('noticePeriod', profile, { type: 'number-int' }), '30');
    assert.equal(valueFor('skills', profile), 'Apex, Lightning Web Components, SOQL');
});

test('missing profile values stay empty (nothing invented)', () => {
    const sparse = { fullName: 'A B' };
    for (const key of ['phone', 'email', 'city', 'noticePeriod', 'expectedCtc', 'totalYears', 'coverNote']) {
        assert.equal(valueFor(key, sparse), null, key);
    }
});

test('select options: notice period, experience ranges, qualification, city', () => {
    const opts = texts => texts.map(text => ({ text, value: text }));

    assert.equal(pickOption(opts(['Select', 'Immediate', '15 Days or less', '1 Month', '2 Months', '3 Months']), 'noticePeriod', '30 days', profile), 3);
    assert.equal(pickOption(opts(['Select', '0-1 Years', '1-2 Years', '2-3 Years']), 'totalYears', '1.8', profile), 2);
    assert.equal(pickOption(opts(['--', 'Fresher', '1 Year', '2 Years', '3 Years']), 'totalYears', '1.8', profile), 3, 'single-value options use the rounded value');
    assert.equal(pickOption(opts(['Select', 'Graduate', 'Post Graduate', 'Doctorate']), 'qualification', 'MCA', profile), 2);
    assert.equal(pickOption(opts(['Select city', 'Bengaluru', 'Jaipur', 'Pune']), 'city', 'Jaipur', profile), 2);
    assert.equal(pickOption(opts(['Select', 'Delhi', 'Mumbai']), 'city', 'Jaipur', profile), -1, 'no guess when the city is absent');
});
