
/*
 * Salesforce Career Agent
 * Job matching and recommendation engine
 *
 * Candidate baseline:
 * - Salesforce Developer
 * - Approximately 1.8–2 years of experience
 * - Preferred locations: Jaipur, Ajmer, Remote India
 *
 * This module uses deterministic rules.
 * AI-based semantic analysis can be added as a separate service.
 */

// ============================================================
// 1. CANDIDATE PROFILE
// ============================================================

const candidateProfile = {
    experienceYears: 2,

    preferredLocations: [
        'jaipur',
        'ajmer',
        'remote'
    ],

    skills: [
        'Salesforce',
        'Apex',
        'Lightning Web Components',
        'JavaScript',
        'SOQL',
        'Apex Triggers',
        'Asynchronous Apex',
        'REST API Integration',
        'Aura',
        'Visualforce',
        'Salesforce Flow',
        'Postman',
        'Git',
        'VS Code'
    ]
};

// ============================================================
// 2. SKILL DEFINITIONS
// ============================================================

const skillGroups = [
    {
        name: 'Salesforce',
        aliases: ['salesforce']
    },
    {
        name: 'Apex',
        aliases: ['apex']
    },
    {
        name: 'Lightning Web Components',
        aliases: ['lightning web components', 'lwc']
    },
    {
        name: 'JavaScript',
        aliases: ['javascript', 'java script']
    },
    {
        name: 'SOQL',
        aliases: ['soql']
    },
    {
        name: 'Apex Triggers',
        aliases: ['apex trigger', 'apex triggers']
    },
    {
        name: 'Asynchronous Apex',
        aliases: [
            'asynchronous apex',
            'batch apex',
            'queueable apex',
            'queueable',
            'future method'
        ]
    },
    {
        name: 'REST API Integration',
        aliases: [
            'rest api',
            'restful api',
            'api integration'
        ]
    },
    {
        name: 'Aura',
        aliases: ['aura components', 'aura framework', 'aura']
    },
    {
        name: 'Visualforce',
        aliases: ['visualforce']
    },
    {
        name: 'Salesforce Flow',
        aliases: ['salesforce flow', 'flow builder']
    },
    {
        name: 'Postman',
        aliases: ['postman']
    },
    {
        name: 'Git',
        aliases: ['git']
    },
    {
        name: 'VS Code',
        aliases: ['vs code', 'visual studio code']
    }
];

const platformSignals = [
    'salesforce',
    'apex',
    'lightning web components',
    'lwc',
    'soql',
    'visualforce',
    'aura',
    'salesforce flow',
    'salesforce platform',
    'health cloud',
    'life sciences cloud',
    'financial services cloud',
    'financial cloud',
    'revenue cloud',
    'commerce cloud',
    'marketing cloud',
    'mulesoft',
    'omni studio',
    'omnistudio',
    'salesforce industries',
    'force.com',
    'crm analytics'
];

const additionalTechnicalSkills = [
    'MuleSoft',
    'Marketing Cloud',
    'Health Cloud',
    'Revenue Cloud',
    'Commerce Cloud',
    'Financial Services Cloud',
    'OmniStudio',
    'Salesforce Industries',
    'CRM Analytics',
    'Data Cloud'
];

// ============================================================
// 3. ROLE CLASSIFICATION CONFIGURATION
// ============================================================

const nonDeveloperRoles = [
    'customer success',
    'account manager',
    'sales manager',
    'business development',
    'talent acquisition',
    'recruiter',
    'accountant',
    'strategy and enablement',
    'marketing technology operations',
    'workday',
    'zuora revenue'
];

const leadershipTitles = [
    'director',
    'vice president',
    'vp ',
    'head of',
    'senior manager',
    'engineering manager',
    'people manager'
];

const leadershipSignals = [
    'people management',
    'manage a team',
    'managing a team',
    'lead a team',
    'leading a team',
    'team management',
    'direct reports',
    'performance management'
];

// ============================================================
// 4. TEXT NORMALIZATION
// ============================================================

function normalizeText(value = '') {
    return String(value)
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&ndash;/gi, '–')
        .replace(/&mdash;/gi, '—')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#(\d+);/g, (_, code) =>
            String.fromCharCode(Number(code))
        )
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function containsAlias(content, alias) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    return new RegExp(
        `(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`,
        'i'
    ).test(content);
}

// ============================================================
// 5. EXPERIENCE EXTRACTION ENGINE
// ============================================================

/*
 * Experience extraction priorities:
 *
 * Overall experience             = Priority 5
 * General relevant experience    = Priority 3
 * Domain-specific hands-on       = Priority 1
 *
 * Example:
 * "2+ years hands-on Salesforce delivery
 *  and 7+ years as a Lead Developer overall"
 *
 * Expected result: 7 years
 */

function extractRequiredExperience(job) {
    const explicitExperience = normalizeText(job.experience || '');

    if (
        explicitExperience &&
        !/^(not specified|not disclosed|n\/a)$/.test(explicitExperience)
    ) {
        const parsed = parseExperienceText(explicitExperience);

        if (parsed !== null) {
            return {
                minYears: parsed,
                evidence: `Job experience field: ${explicitExperience}`,
                confidence: 'High',
                source: 'experience_field'
            };
        }
    }

    const description = normalizeText(job.description || '');

    const regex =
        /\b(\d+(?:\.\d+)?)\s*(?:[-–—to]\s*(\d+(?:\.\d+)?))?\s*\+?\s*(?:years?|yrs?)\b/gi;

    const matches = [...description.matchAll(regex)];

    if (!matches.length) {
        return {
            minYears: null,
            evidence: 'No explicit experience requirement found',
            confidence: 'Unverified',
            source: 'description'
        };
    }

    const candidates = matches.map((match, index) => {
        const start = match.index;
        const end = start + match[0].length;

        const previousEnd = index === 0
            ? 0
            : matches[index - 1].index +
              matches[index - 1][0].length;

        const nextStart = index === matches.length - 1
            ? description.length
            : matches[index + 1].index;

        // Keep each experience requirement in its own segment.
        // This prevents a later "overall" phrase from being
        // incorrectly attached to an earlier hands-on requirement.

        const before = description.slice(
            Math.max(previousEnd, start - 100),
            start
        );

        const after = description.slice(
            end,
            Math.min(nextStart, end + 220)
        );

        const context = `${before} ${match[0]} ${after}`
            .replace(/\s+/g, ' ')
            .trim();

        const overallPatterns = [
            /\boverall\b/,
            /\btotal experience\b/,
            /\bprofessional experience\b/,
            /\bindustry expertise\b/,
            /\btechnology development experience\b/,
            /\bexperience in developing technology solutions\b/,
            /\bsoftware engineering experience\b/,
            /\blead developer\b/,
            /\bdelivery experience\b/,
            /\bwork experience\b/,
            /\byears of experience\b/,
            /\bexperience developing\b/
        ];

        const domainPatterns = [
            /\bhands-on\b/,
            /\bhands on\b/,
            /\bconfiguration\b/,
            /\bconfiguring\b/,
            /\bworking with\b/
        ];

        const domainNames = [
            'salesforce',
            'marketing cloud',
            'health cloud',
            'revenue cloud',
            'financial cloud',
            'financial services cloud',
            'communications cloud',
            'commerce cloud',
            'pardot',
            'crm analytics',
            'mulesoft'
        ];

        const isOverall = overallPatterns.some(pattern =>
            pattern.test(context)
        );

        const isDomainSpecific =
            domainPatterns.some(pattern => pattern.test(context)) &&
            domainNames.some(domain => context.includes(domain));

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
            maxYears: match[2] ? Number(match[2]) : null,
            priority,
            type,
            context,
            evidence: `${type}: ${context}`
        };
    });

    candidates.sort((a, b) => {
        if (a.priority !== b.priority) {
            return b.priority - a.priority;
        }

        return b.minYears - a.minYears;
    });

    const selected = candidates[0];

    return {
        minYears: selected.minYears,
        maxYears: selected.maxYears,
        evidence: selected.evidence,
        confidence: selected.priority === 5 ? 'High' : 'Medium',
        source: 'description'
    };
}

function parseExperienceText(text) {
    const normalized = normalizeText(text);

    const match = normalized.match(
        /\b(\d+(?:\.\d+)?)\s*(?:\+\s*|[-–—to]\s*\d+(?:\.\d+)?\s*)?(?:years?|yrs?)\b/i
    );

    return match ? Number(match[1]) : null;
}

// ============================================================
// 6. ROLE CLASSIFICATION
// ============================================================

function classifyRole(title) {
    const value = normalizeText(title);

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

    if (
        value.includes('administrator') ||
        value.includes('salesforce admin')
    ) {
        return 'Administration';
    }

    return 'Other';
}

function classifySeniority(title) {
    const value = normalizeText(title);

    if (value.includes('director') || value.includes('vice president')) {
        return 'Director';
    }

    if (value.includes('architect')) {
        return 'Architect';
    }

    if (value.includes('lead')) {
        return 'Lead';
    }

    if (value.includes('manager')) {
        return 'Manager';
    }

    if (value.includes('senior')) {
        return 'Senior';
    }

    if (value.includes('junior') || value.includes('associate')) {
        return 'Junior';
    }

    return 'Mid-Level';
}

// ============================================================
// 7. SKILL EXTRACTION AND CLASSIFICATION
// ============================================================

const mandatoryKeywords = [
    'required',
    'mandatory',
    'must have',
    'must possess',
    'minimum qualification',
    'strong knowledge',
    'proficient in',
    'hands-on experience',
    'hands on experience',
    'experience in',
    'expertise in',
    'responsible for developing'
];

const preferredKeywords = [
    'preferred',
    'preferably',
    'good to have',
    'nice to have',
    'desirable',
    'added advantage',
    'plus point',
    'bonus'
];

function classifySkillEvidence(context) {
    const value = normalizeText(context);

    if (preferredKeywords.some(keyword => value.includes(keyword))) {
        return 'Preferred';
    }

    if (mandatoryKeywords.some(keyword => value.includes(keyword))) {
        return 'Mandatory';
    }

    return 'Mentioned';
}

function extractJobSkills(description) {
    const content = normalizeText(description);

    const mandatorySkills = [];
    const preferredSkills = [];
    const mentionedSkills = [];

    const skillEvidence = [];

    for (const skill of skillGroups) {
        const occurrences = [];

        for (const alias of skill.aliases) {
            const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

            const regex = new RegExp(
                `(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`,
                'gi'
            );

            let match;

            while ((match = regex.exec(content)) !== null) {
                const start = Math.max(0, match.index - 110);
                const end = Math.min(
                    content.length,
                    match.index + match[0].length + 110
                );

                occurrences.push(
                    content.slice(start, end)
                );
            }
        }

        if (!occurrences.length) {
            continue;
        }

        const classifications = occurrences.map(context => ({
            classification: classifySkillEvidence(context),
            context
        }));

        let classification = 'Mentioned';

        if (classifications.some(item =>
            item.classification === 'Mandatory'
        )) {
            classification = 'Mandatory';
        } else if (classifications.some(item =>
            item.classification === 'Preferred'
        )) {
            classification = 'Preferred';
        }

        if (classification === 'Mandatory') {
            mandatorySkills.push(skill.name);
        } else if (classification === 'Preferred') {
            preferredSkills.push(skill.name);
        } else {
            mentionedSkills.push(skill.name);
        }

        skillEvidence.push({
            skill: skill.name,
            classification,
            evidence: classifications[0].context
        });
    }

    return {
        mandatorySkills,
        preferredSkills,
        mentionedSkills,
        matchedSkills: [
            ...new Set([
                ...mandatorySkills,
                ...preferredSkills,
                ...mentionedSkills
            ])
        ],
        skillEvidence
    };
}

function extractAdditionalSkills(description) {
    const content = normalizeText(description);

    return additionalTechnicalSkills.filter(skill =>
        containsAlias(content, skill.toLowerCase())
    );
}

// ============================================================
// 8. LOCATION MATCHING
// ============================================================

function calculateLocationScore(location) {
    const value = normalizeText(location);

    if (
        candidateProfile.preferredLocations.some(place =>
            value.includes(place)
        )
    ) {
        return {
            score: 15,
            matched: true,
            reason: 'Preferred location matched'
        };
    }

    if (value.includes('india')) {
        return {
            score: 8,
            matched: false,
            reason: 'Other location within India'
        };
    }

    if (
        value.includes('remote') ||
        value.includes('work from home')
    ) {
        return {
            score: 15,
            matched: true,
            reason: 'Remote work opportunity'
        };
    }

    return {
        score: 0,
        matched: false,
        reason: 'Preferred location not identified'
    };
}

// ============================================================
// 9. EXPERIENCE SCORING
// ============================================================

function calculateExperienceScore(requiredYears) {
    if (requiredYears === null || requiredYears === undefined) {
        return {
            score: 10,
            category: 'Unverified',
            eligible: true
        };
    }

    if (requiredYears <= 2) {
        return {
            score: 20,
            category: 'Strong Experience Alignment',
            eligible: true
        };
    }

    if (requiredYears <= 3) {
        return {
            score: 15,
            category: 'Possible Match',
            eligible: true
        };
    }

    if (requiredYears <= 5) {
        return {
            score: 6,
            category: 'Stretch Role',
            eligible: true
        };
    }

    return {
        score: 0,
        category: 'Not Suitable',
        eligible: false
    };
}

// ============================================================
// 10. TECHNICAL SKILL SCORING
// ============================================================

function calculateSkillScore(skillAnalysis) {
    const mandatory = skillAnalysis.mandatorySkills;
    const preferred = skillAnalysis.preferredSkills;
    const mentioned = skillAnalysis.mentionedSkills;

    const mandatoryScore = Math.round(
        (mandatory.length / skillGroups.length) * 28
    );

    const preferredScore = Math.round(
        (preferred.length / skillGroups.length) * 8
    );

    const mentionedScore = Math.round(
        (mentioned.length / skillGroups.length) * 4
    );

    return Math.min(
        40,
        mandatoryScore + preferredScore + mentionedScore
    );
}

// ============================================================
// 11. FINAL JOB MATCHING ENGINE
// ============================================================

export function matchJob(job) {
    const title = normalizeText(job.title || '');
    const description = normalizeText(job.description || '');

    const content = `${title} ${description}`;

    // Role classification
    const roleCategory = classifyRole(title);
    const seniority = classifySeniority(title);

    // Salesforce relevance
    const matchedPlatformSignals = platformSignals.filter(signal =>
        containsAlias(content, signal)
    );

    const isSalesforceRelevant =
        containsAlias(title, 'salesforce') ||
        matchedPlatformSignals.length >= 2;

    // Skill analysis
    const skillAnalysis = extractJobSkills(description);

    const matchedSkills = skillAnalysis.matchedSkills;

    const candidateSkills = candidateProfile.skills;

    const candidateSkillsNotRequested = candidateSkills.filter(skill =>
        !matchedSkills.includes(skill)
    );

    const additionalSkills = extractAdditionalSkills(description);

    const skillScore = calculateSkillScore(skillAnalysis);

    // Title scoring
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

    // Location scoring
    const locationResult = calculateLocationScore(job.location || '');

    // Experience analysis
    const experience = extractRequiredExperience(job);

    const experienceResult = calculateExperienceScore(
        experience.minYears
    );

    // Development role eligibility
    const developmentSkills = [
        'Apex',
        'Lightning Web Components',
        'JavaScript',
        'SOQL',
        'Apex Triggers',
        'Asynchronous Apex',
        'REST API Integration',
        'Aura',
        'Visualforce'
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

    // Leadership analysis
    const hasLeadershipTitle = roleCategory === 'Leadership';

    const hasLeadershipResponsibilities = leadershipSignals.some(
        phrase => description.includes(phrase)
    );

    // Total score
    const score = Math.min(
        100,
        skillScore +
        titleScore +
        locationResult.score +
        experienceResult.score
    );

    // ========================================================
    // 12. RECOMMENDATION ENGINE
    // ========================================================

    const reasons = [];

    if (isSalesforceRelevant) {
        reasons.push('Salesforce platform relevance identified');
    } else {
        reasons.push('Insufficient Salesforce platform relevance');
    }

    if (matchedSkills.length) {
        reasons.push(
            `${matchedSkills.length} candidate skill groups found in the job description`
        );
    }

    if (skillAnalysis.mandatorySkills.length) {
        reasons.push(
            `${skillAnalysis.mandatorySkills.length} mandatory candidate skills identified`
        );
    }

    if (experience.minYears === null) {
        reasons.push('Overall experience requirement is unverified');
    } else {
        reasons.push(
            `${experience.minYears}+ years overall experience detected`
        );
    }

    if (locationResult.matched) {
        reasons.push('Preferred location matched');
    }

    if (hasLeadershipResponsibilities) {
        reasons.push('People-management responsibilities detected');
    }

    let recommendation;

    // Hard eligibility rules
    if (
        !isSalesforceRelevant ||
        roleCategory === 'Non-Development' ||
        roleCategory === 'Leadership' ||
        roleCategory === 'Architecture' ||
        !isDevelopmentRole
    ) {
        recommendation = 'Not Suitable';
    } else if (!experienceResult.eligible) {
        recommendation = 'Not Suitable';
    } else if (hasLeadershipResponsibilities) {
        recommendation = 'Stretch Role';
    } else if (
        experience.minYears !== null &&
        experience.minYears >= 4
    ) {
        recommendation = 'Stretch Role';
    } else if (
        experience.minYears !== null &&
        experience.minYears === 3
    ) {
        recommendation = 'Possible Match';
    } else if (
        seniority === 'Senior' &&
        experience.minYears === null
    ) {
        recommendation = 'Stretch Role';
    } else if (score >= 70) {
        recommendation = 'Strong Match';
    } else if (score >= 50) {
        recommendation = 'Possible Match';
    } else {
        recommendation = 'Low Match';
    }

    // ========================================================
    // 13. STRUCTURED RESPONSE
    // ========================================================

    return {
        score,

        recommendation,

        roleCategory,

        seniority,

        isSalesforceRelevant,

        isDevelopmentRole,

        candidateExperience: candidateProfile.experienceYears,

        requiredExperience: experience.minYears,

        experienceEvidence: experience.evidence,

        experienceConfidence: experience.confidence,

        experienceSource: experience.source,

        experienceCategory: experienceResult.category,

        matchedSkills,

        mandatorySkills: skillAnalysis.mandatorySkills,

        preferredSkills: skillAnalysis.preferredSkills,

        mentionedSkills: skillAnalysis.mentionedSkills,

        skillEvidence: skillAnalysis.skillEvidence,

        candidateSkillsNotRequested,

        additionalSkills,

        hasLeadershipResponsibilities,

        locationMatched: locationResult.matched,

        reasons,

        breakdown: {
            skills: skillScore,
            title: titleScore,
            location: locationResult.score,
            experience: experienceResult.score
        }
    };
}

// ============================================================
// 14. OPTIONAL PROFILE ACCESS
// ============================================================

export function getCandidateProfile() {
    return {
        ...candidateProfile,
        skills: [...candidateProfile.skills],
        preferredLocations: [
            ...candidateProfile.preferredLocations
        ]
    };
}
