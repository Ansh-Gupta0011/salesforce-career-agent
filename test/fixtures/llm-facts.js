/*
 * Builders for LLM outputs used in tests. These are FAKE model responses:
 * they let us test validation and reconciliation without calling a provider.
 */

export function makeFacts(overrides = {}) {
    const base = {
        roleCategory: 'Salesforce Developer',
        seniority: 'Mid-Level',
        isSalesforceDevelopmentRole: true,
        experience: { overallMinYears: null, overallMaxYears: null, salesforceMinYears: null, confidence: 'Low', evidence: null },
        requiresPeopleManagement: false,
        peopleManagementEvidence: null,
        skills: [],
        workMode: 'Unknown',
        employmentType: 'Unknown',
        salaryLpa: { min: null, max: null },
        contactEmails: [],
        responsibilitiesSummary: 'Builds Salesforce features.',
        redFlags: []
    };

    return {
        ...base,
        ...overrides,
        experience: { ...base.experience, ...(overrides.experience || {}) }
    };
}

/** Fake LLM client that returns canned facts and counts calls. */
export function fakeLlm(factsFor = () => makeFacts(), { fail = false } = {}) {
    const client = {
        enabled: true,
        provider: 'fake',
        model: 'fake-model',
        calls: 0,
        async generateJson({ user }) {
            client.calls++;
            if (fail) throw new Error('HTTP 503 from fake provider');
            return { data: factsFor(user), usage: { inputTokens: 1000, outputTokens: 200 } };
        }
    };
    return client;
}
