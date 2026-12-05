
const skillGroups = [
    { name: 'Salesforce', aliases: ['salesforce'] },
    { name: 'Apex', aliases: ['apex'] },
    { name: 'Lightning Web Components', aliases: ['lightning web components', 'lwc'] },
    { name: 'JavaScript', aliases: ['javascript'] },
    { name: 'SOQL', aliases: ['soql'] },
    { name: 'Apex Triggers', aliases: ['apex trigger', 'apex triggers'] },
    {
        name: 'Asynchronous Apex',
        aliases: ['asynchronous apex', 'batch apex', 'queueable', 'future method']
    },
    {
        name: 'REST API Integration',
        aliases: ['rest api', 'api integration', 'restful api']
    },
    { name: 'Aura', aliases: ['aura'] },
    { name: 'Visualforce', aliases: ['visualforce'] },
    { name: 'Salesforce Flow', aliases: ['salesforce flow', 'flow builder'] },
    { name: 'Postman', aliases: ['postman'] },
    { name: 'Git', aliases: ['git'] },
    { name: 'VS Code', aliases: ['vs code', 'visual studio code'] }
];

const platformSignals = [
    'salesforce', 'apex', 'lightning web components', 'lwc',
    'soql', 'visualforce', 'aura', 'salesforce flow',
    'salesforce platform', 'health cloud', 'life sciences cloud',
    'financial services cloud', 'revenue cloud', 'commerce cloud',
    'marketing cloud', 'omni studio', 'omnistudio',
    'salesforce industries', 'force.com', 'crm analytics'
];

const preferredLocations = ['jaipur', 'ajmer', 'remote'];

const nonDeveloperRoles = [
    'customer success', 'account manager', 'sales manager',
    'business development', 'talent acquisition', 'recruiter',
    'accountant', 'strategy and enablement',
    'marketing technology operations', 'workday', 'zuora revenue'
];

const leadershipTitles = [
    'director', 'vice president', 'vp ', 'head of',
    'senior manager', 'engineering manager', 'people manager'
];

function containsAlias(content, alias) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    return new RegExp(
        `(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`,
        'i'
    ).test(content);
}

function parseExperienceText(text) {
    const match = String(text).match(
        /(\d+(?:\.\d+)?)\s*(?:\+\s*|[-–to]\s*\d+(?:\.\d+)?\s*)?(?:years?|yrs?)/i
    );

    return match ? Number(match[1]) : null;
}

function extractRequiredExperience(job) {
    const explicitExperience = job.experience?.trim();

    if (
        explicitExperience &&
        !/^(not specified|not disclosed|n\/a)$/i.test(explicitExperience)
    ) {
        const parsed = parseExperienceText(explicitExperience);

        if (parsed !== null) {
            return {
                minYears: parsed,
                evidence: `Job experience field: ${explicitExperience}`
            };
        }
    }

    const description = job.description || '';

    const regex =
        /\b(\d+(?:\.\d+)?)\s*(?:[-–to]\s*(\d+(?:\.\d+)?))?\s*\+?\s*(?:years?|yrs?)\b/gi;

    const matches = [...description.matchAll(regex)];

    if (!matches.length) {
        return {
            minYears: null,
            evidence: 'No explicit experience requirement found'
        };
    }

    const candidates = matches.map((match, index) => {
        const start = match.index;
        const end = start + match[0].length;
        const nextMatch = matches[index + 1];

        const contextEnd = nextMatch
            ? nextMatch.index
            : Math.min(description.length, end + 180);

        const context = description
            .slice(start, contextEnd)
            .replace(/\s+/g, ' ')
            .trim();

        const normalized = context.toLowerCase();

        const isOverall =
            /\b(overall|total)\b/.test(normalized) ||
            /\bprofessional experience\b/.test(normalized) ||
            /\bindustry expertise\b/.test(normalized) ||
            /\btechnology development experience\b/.test(normalized) ||
            /\bexperience in developing technology solutions\b/.test(normalized) ||
            /\bsoftware engineering experience\b/.test(normalized) ||
            /\blead developer\b/.test(normalized) ||
            /\bdelivery experience\b/.test(normalized);

        const isDomainSpecific =
            /\b(hands-on|configuration|configuring|working with|delivery in)\b/.test(normalized) &&
            /\b(salesforce|marketing cloud|health cloud|revenue cloud|financial cloud|communications cloud|commerce cloud|pardot|crm analytics)\b/.test(normalized);

        let priority = 3;
        let type = 'Relevant experience';

        if (isOverall) {
            priority = 5;
            type = 'Overall experience';
        } else if (isDomainSpecific) {
            priority = 1;
            type = 'Domain-specific experience';
        }

        return {
            minYears: Number(match[1]),
            priority,
            type,
            evidence: `${type}: ${context}`
        };
    });

    candidates.sort((a, b) =>
        b.priority - a.priority || b.minYears - a.minYears
    );

    return {
        minYears: candidates[0].minYears,
        evidence: candidates[0].evidence
    };
}

function classifyRole(title) {
    const value = title.toLowerCase();

    if (nonDeveloperRoles.some(keyword => value.includes(keyword))) {
        return 'Non-Development';
    }

    if (leadershipTitles.some(keyword => value.includes(keyword))) {
        return 'Leadership';
    }

    if (value.includes('architect')) {
        return 'Architecture';
    }

    if (
        value.includes('developer') ||
        value.includes('engineer') ||
        value.includes('engineering') ||
        value.includes('programmer')
    ) {
        return 'Development';
    }

    if (value.includes('technical consultant')) {
        return 'Technical Consulting';
    }

    if (value.includes('administrator')) {
        return 'Administration';
    }

    return 'Other';
}

export function matchJob(job) {
    const title = String(job.title || '').toLowerCase();
    const description = String(job.description || '').toLowerCase();
    const content = `${title} ${description}`;

    const roleCategory = classifyRole(title);

    const matchedPlatformSignals = platformSignals.filter(signal =>
        containsAlias(content, signal)
    );

    const isSalesforceRelevant =
        containsAlias(title, 'salesforce') ||
        matchedPlatformSignals.length >= 2;

    const matchedSkills = skillGroups
        .filter(skill =>
            skill.aliases.some(alias => containsAlias(content, alias))
        )
        .map(skill => skill.name);

    const missingSkills = skillGroups
        .filter(skill => !matchedSkills.includes(skill.name))
        .map(skill => skill.name);

    const skillScore = Math.round(
        (matchedSkills.length / skillGroups.length) * 40
    );

    let titleScore = 0;

    if (roleCategory === 'Development') {
        titleScore = 25;
    } else if (roleCategory === 'Technical Consulting') {
        titleScore = 18;
    } else if (roleCategory === 'Administration') {
        titleScore = 12;
    } else if (roleCategory === 'Other') {
        titleScore = 5;
    }

    const location = String(job.location || '').toLowerCase();

    let locationScore = 0;

    if (preferredLocations.some(place => location.includes(place))) {
        locationScore = 15;
    } else if (location.includes('india')) {
        locationScore = 8;
    }

    const experience = extractRequiredExperience(job);

    let experienceScore = 10;

    if (experience.minYears !== null) {
        if (experience.minYears <= 2) {
            experienceScore = 20;
        } else if (experience.minYears <= 3) {
            experienceScore = 15;
        } else if (experience.minYears <= 5) {
            experienceScore = 6;
        } else {
            experienceScore = 0;
        }
    }

    const isSeniorTitle = /\bsenior\b/i.test(title);

    const leadershipSignals = [
        'lead a team', 'leading a team', 'manage a team',
        'managing a team', 'mentor developers',
        'mentoring developers', 'team leadership', 'people management'
    ];

    const hasLeadershipResponsibilities = leadershipSignals.some(
        phrase => description.includes(phrase)
    );

    const developmentSkills = [
        'Apex', 'Lightning Web Components', 'JavaScript',
        'SOQL', 'Apex Triggers', 'Asynchronous Apex',
        'REST API Integration', 'Aura', 'Visualforce'
    ];

    const developmentSkillCount = matchedSkills.filter(skill =>
        developmentSkills.includes(skill)
    ).length;

    const isDevelopmentRole =
        roleCategory === 'Development' ||
        (
            roleCategory === 'Technical Consulting' &&
            developmentSkillCount >= 2
        );

    const score = Math.min(
        100,
        skillScore + titleScore + locationScore + experienceScore
    );

    const reasons = [];

    if (!isSalesforceRelevant) {
        reasons.push('Insufficient Salesforce platform relevance');
    }

    if (matchedSkills.length) {
        reasons.push(`${matchedSkills.length} technical skill groups matched`);
    } else {
        reasons.push('No matching technical skills found');
    }

    if (experience.minYears === null) {
        reasons.push('Overall experience requirement not verified');
    } else {
        reasons.push(
            `${experience.minYears}+ years minimum overall experience detected`
        );
    }

    if (isSeniorTitle) {
        reasons.push('Senior-level title detected');
    }

    if (hasLeadershipResponsibilities) {
        reasons.push('Leadership responsibilities detected');
    }

    let recommendation;

    if (
        !isSalesforceRelevant ||
        roleCategory === 'Non-Development' ||
        roleCategory === 'Leadership' ||
        roleCategory === 'Architecture' ||
        !isDevelopmentRole
    ) {
        recommendation = 'Not Suitable';
    } else if (
        experience.minYears !== null &&
        experience.minYears > 5
    ) {
        recommendation = 'Not Suitable';
    } else if (
        experience.minYears !== null &&
        experience.minYears > 3
    ) {
        recommendation = 'Stretch Role';
    } else if (
        hasLeadershipResponsibilities ||
        (isSeniorTitle && experience.minYears === null)
    ) {
        recommendation = 'Stretch Role';
    } else if (score >= 70) {
        recommendation = 'Strong Match';
    } else if (score >= 50) {
        recommendation = 'Possible Match';
    } else {
        recommendation = 'Low Match';
    }

    return {
        score,
        recommendation,
        roleCategory,
        isSalesforceRelevant,
        isDevelopmentRole,
        matchedSkills,
        missingSkills,
        requiredExperience: experience.minYears,
        experienceEvidence: experience.evidence,
        isSeniorTitle,
        hasLeadershipResponsibilities,
        reasons,
        breakdown: {
            skills: skillScore,
            title: titleScore,
            location: locationScore,
            experience: experienceScore
        }
    };
}
