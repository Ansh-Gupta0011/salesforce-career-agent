import { SECTION, segment } from './text.js';

/*
 * Skill catalogue + context-aware extraction.
 *
 * Each skill occurrence is classified from its section and sentence:
 *   mandatory  - Requirements/Responsibilities sections, or required cues
 *                ("must", "strong", "hands-on", "experience in/with", "develop")
 *   preferred  - Preferred section, or cues like "preferred", "nice to have", "is a plus"
 *   optional   - "exposure to", "familiarity with", "optional"
 *   mentioned  - anywhere else (e.g. a passing reference)
 * Mentions inside About/Benefits sections are ignored entirely, so the
 * company introduction ("Salesforce is the #1 CRM") never counts as a requirement.
 * A skill's final class is its strongest occurrence.
 */

const SF_DOC = /salesforce|\bapex\b|\bsfdc\b|\blwc\b/i;

// requiresDoc: only count the alias when the whole description is Salesforce-related.
export const SKILL_CATALOG = [
    // Core platform
    { id: 'salesforce_platform', name: 'Salesforce Platform', category: 'Salesforce Platform', core: true,
        pattern: /salesforce (platform|development|developer|lightning platform|ecosystem)|force\.com|lightning platform|\bsfdc\b|\bsalesforce\b/i },
    { id: 'apex', name: 'Apex', category: 'Programming', core: true, pattern: /\bapex\b/i },
    { id: 'apex_triggers', name: 'Apex Triggers', category: 'Programming', core: true,
        pattern: /\bapex triggers?\b|\btrigger (frameworks?|handlers?)\b|\btriggers\b/i, requiresDoc: /\bapex\b/i },
    { id: 'batch_apex', name: 'Batch Apex', category: 'Programming', pattern: /\bbatch apex\b|database\.batchable|\bbatch (classes|jobs)\b/i, requiresDoc: SF_DOC },
    { id: 'queueable_apex', name: 'Queueable Apex', category: 'Programming', pattern: /\bqueueables?\b/i },
    { id: 'future_methods', name: 'Future Methods', category: 'Programming', pattern: /@future\b|\bfuture methods?\b/i },
    { id: 'async_apex', name: 'Asynchronous Apex', category: 'Programming',
        pattern: /\basync(hronous)? apex\b/i, impliedBy: ['batch_apex', 'queueable_apex', 'future_methods'] },
    { id: 'scheduled_apex', name: 'Scheduled Apex', category: 'Programming', pattern: /\bschedul(ed|able) apex\b|\bschedulable\b/i },
    { id: 'apex_testing', name: 'Apex Testing', category: 'Programming', pattern: /\btest classes\b|\bcode coverage\b|\bapex (unit )?tests?\b/i },
    { id: 'lwc', name: 'Lightning Web Components', category: 'Frontend', core: true, pattern: /\blwc\b|lightning web components?/i },
    { id: 'aura', name: 'Aura Components', category: 'Frontend', pattern: /\baura\b/i },
    { id: 'visualforce', name: 'Visualforce', category: 'Frontend', pattern: /visualforce|\bvf pages?\b/i },
    { id: 'soql', name: 'SOQL', category: 'Data', core: true, pattern: /\bsoql\b/i },
    { id: 'sosl', name: 'SOSL', category: 'Data', pattern: /\bsosl\b/i },

    // Automation / declarative
    { id: 'flow', name: 'Salesforce Flow', category: 'Automation',
        pattern: /\bflow builder\b|\b(salesforce|screen|record[- ]triggered|scheduled[- ]triggered|autolaunched|lightning) flows?\b|(?<!(data|cash|work|process|information|value|traffic|order|signal) )\bflows\b/i,
        requiresDoc: SF_DOC },
    { id: 'process_builder', name: 'Process Builder', category: 'Automation', pattern: /process builder/i },
    { id: 'declarative_config', name: 'Declarative Configuration', category: 'Salesforce Platform',
        pattern: /declarative (tools|development|features|configuration)|point[- ]and[- ]click|validation rules?|page layouts?|record types?|custom objects?/i },
    { id: 'security_model', name: 'Salesforce Security Model', category: 'Salesforce Platform',
        pattern: /sharing (rules|model|settings)|permission sets?|role hierarchy|org[- ]wide defaults|\bowds?\b/i },

    // Integration
    { id: 'rest_api', name: 'REST API Integration', category: 'Integration', core: true,
        pattern: /\brest(ful)?\s*(apis?|services|web services|integrations?|callouts?)\b|\bapi integrations?\b/i },
    { id: 'soap_api', name: 'SOAP API', category: 'Integration', pattern: /\bsoap\b/i },
    { id: 'platform_events', name: 'Platform Events', category: 'Integration', pattern: /platform events?/i },
    { id: 'cdc', name: 'Change Data Capture', category: 'Integration', pattern: /change data capture/i },
    { id: 'mulesoft', name: 'MuleSoft', category: 'Integration', pattern: /mulesoft/i },

    // Web / languages
    { id: 'javascript', name: 'JavaScript', category: 'Programming', core: true, pattern: /\bjavascript\b|\bes6\b|\becmascript\b/i },
    { id: 'html_css', name: 'HTML/CSS', category: 'Frontend', pattern: /\bhtml5?\b|\bcss3?\b/i },
    { id: 'typescript', name: 'TypeScript', category: 'Programming', pattern: /\btypescript\b/i },
    { id: 'java', name: 'Java', category: 'Programming', pattern: /\bjava\b(?!\s*script)/i },
    { id: 'python', name: 'Python', category: 'Programming', pattern: /\bpython\b/i },
    { id: 'sql', name: 'SQL', category: 'Data', pattern: /\bsql\b/i },

    // DevOps / tools
    { id: 'git', name: 'Git', category: 'DevOps', pattern: /\bgit\b|\bgithub\b|\bgitlab\b|\bbitbucket\b/i },
    { id: 'sfdx', name: 'Salesforce DX / CLI', category: 'DevOps', pattern: /\bsfdx\b|salesforce dx|\bsf cli\b|salesforce cli/i },
    { id: 'cicd', name: 'CI/CD', category: 'DevOps', pattern: /\bci\s*\/\s*cd\b|continuous integration|continuous delivery/i },
    { id: 'copado', name: 'Copado', category: 'DevOps', pattern: /copado/i },
    { id: 'gearset', name: 'Gearset', category: 'DevOps', pattern: /gearset/i },
    { id: 'deployments', name: 'Salesforce Deployments', category: 'DevOps',
        pattern: /change sets?|\bdeployments?\b|ant migration|metadata api|release management/i, requiresDoc: SF_DOC },
    { id: 'data_migration', name: 'Data Migration', category: 'Data', pattern: /data migrations?|data loader|dataloader|data import wizard/i },
    { id: 'postman', name: 'Postman', category: 'Tools', pattern: /\bpostman\b/i },
    { id: 'vscode', name: 'VS Code', category: 'Tools', pattern: /\bvs ?code\b|visual studio code/i },
    { id: 'agile', name: 'Agile/Scrum', category: 'Other', pattern: /\bagile\b|\bscrum\b/i },

    // Clouds / products
    { id: 'sales_cloud', name: 'Sales Cloud', category: 'Salesforce Platform', pattern: /sales cloud/i },
    { id: 'service_cloud', name: 'Service Cloud', category: 'Salesforce Platform', pattern: /service cloud/i },
    { id: 'experience_cloud', name: 'Experience Cloud', category: 'Salesforce Platform', pattern: /experience cloud|community cloud/i },
    { id: 'marketing_cloud', name: 'Marketing Cloud', category: 'Salesforce Platform', pattern: /marketing cloud|\bampscript\b|journey builder/i },
    { id: 'commerce_cloud', name: 'Commerce Cloud', category: 'Salesforce Platform', pattern: /commerce cloud|b2b commerce|b2c commerce/i },
    { id: 'health_cloud', name: 'Health Cloud', category: 'Salesforce Platform', pattern: /health cloud/i },
    { id: 'fsc', name: 'Financial Services Cloud', category: 'Salesforce Platform', pattern: /financial services cloud|financial cloud|\bfsc\b|\bfins\b/i },
    { id: 'field_service', name: 'Field Service', category: 'Salesforce Platform', pattern: /field service( lightning)?|\bfsl\b/i },
    { id: 'cpq', name: 'CPQ / Revenue Cloud', category: 'Salesforce Platform', pattern: /\bcpq\b|revenue cloud/i },
    { id: 'omnistudio', name: 'OmniStudio', category: 'Salesforce Platform', pattern: /omnistudio|vlocity|omniscripts?|flexcards?|integration procedures?/i },
    { id: 'data_cloud', name: 'Data Cloud', category: 'Salesforce Platform', pattern: /data cloud/i },
    { id: 'crm_analytics', name: 'CRM Analytics', category: 'Salesforce Platform', pattern: /crm analytics|tableau crm|einstein analytics/i },
    { id: 'agentforce', name: 'Agentforce / Einstein AI', category: 'Salesforce Platform', pattern: /agentforce|einstein (gpt|copilot)|prompt builder/i },
    { id: 'heroku', name: 'Heroku', category: 'Salesforce Platform', pattern: /heroku/i },

    // Certifications
    { id: 'cert_pd1', name: 'Platform Developer I Certification', category: 'Certification',
        pattern: /platform developer (i|1)\b(?!i)|\bpd ?1\b/i },
    { id: 'cert_pd2', name: 'Platform Developer II Certification', category: 'Certification',
        pattern: /platform developer (ii|2)\b|\bpd ?2\b/i },
    { id: 'cert_admin', name: 'Salesforce Administrator Certification', category: 'Certification',
        pattern: /administrator certification|certified (salesforce )?administrator|\badm[- ]?201\b/i },
    { id: 'cert_app_builder', name: 'Platform App Builder Certification', category: 'Certification', pattern: /platform app builder/i }
];

export const SKILL_BY_ID = Object.fromEntries(SKILL_CATALOG.map(skill => [skill.id, skill]));

const OPTIONAL_CUE = /\b(optional|exposure to|familiarity with|awareness of|basic understanding)\b/i;
const PREFERRED_CUE = /\b(prefer(red|ably)?|nice[- ]to[- ]have|good[- ]to[- ]have|bonus|desir(ed|able)|ideally|advantage(ous)?|plus)\b/i;
const PREFERRED_AFTER = /^[^.;]*?\b(is|are|would be|will be)\s+(an?\s+)?(plus|advantage|bonus|preferred)\b|^[^.;]*?\(?preferred\)?\s*[.;]?\s*$/i;
// Includes inline list lead-ins common on Naukri/LinkedIn ("Key skills: Apex, LWC, ...").
const REQUIRED_CUE = /\b(must|required|mandatory|essential|strong|solid|proficien\w*|hands[- ]on|expertise|expert|experience (in|with|on)|experienced (in|with)|knowledge of|minimum|demonstrated|proven|develop\w*|build\w*|design\w*|implement\w*|writ(e|ing)|customi[sz]\w*|deep|key skills?|skill ?set|tech(nical)? stack|primary skills?)\b|\bskills?( required| needed)?\s*:/i;

const RANK = { mandatory: 4, preferred: 3, optional: 2, mentioned: 1 };

export function classifyOccurrence(unit, index, length) {
    const before = unit.text.slice(0, index);
    const after = unit.text.slice(index + length);

    if (unit.section === SECTION.PREFERRED) return 'preferred';
    if (PREFERRED_CUE.test(before.slice(-60)) || PREFERRED_AFTER.test(after)) return 'preferred';
    if (OPTIONAL_CUE.test(before.slice(-60))) return 'optional';
    if (unit.section === SECTION.REQUIRED || unit.section === SECTION.RESPONSIBILITIES) return 'mandatory';
    if (REQUIRED_CUE.test(unit.text)) return 'mandatory';

    return 'mentioned';
}

export function extractSkills(description = '', { title = '' } = {}) {
    const units = segment(description);
    const fullText = `${title}\n${description}`;
    const found = new Map();

    for (const skill of SKILL_CATALOG) {
        if (skill.requiresDoc && !skill.requiresDoc.test(fullText)) continue;

        const pattern = new RegExp(skill.pattern.source, skill.pattern.flags.includes('g') ? skill.pattern.flags : `${skill.pattern.flags}g`);

        for (const unit of units) {
            if (unit.section === SECTION.ABOUT) continue;

            for (const match of unit.text.matchAll(pattern)) {
                const level = classifyOccurrence(unit, match.index, match[0].length);
                const current = found.get(skill.id);

                if (!current || RANK[level] > RANK[current.level]) {
                    found.set(skill.id, { id: skill.id, name: skill.name, level, evidence: unit.text.slice(0, 220) });
                }
            }
        }
    }

    // The "Salesforce" platform skill is only a requirement for Salesforce-focused jobs,
    // not because the employer is Salesforce. Demote it unless platform work is evident.
    const platform = found.get('salesforce_platform');
    const hasPlatformWork = ['apex', 'lwc', 'soql', 'visualforce', 'aura', 'flow', 'declarative_config'].some(id => found.has(id))
        || /salesforce (developer|development|platform|implementation|delivery)|salesforce technical/i.test(fullText);
    if (platform && !hasPlatformWork) {
        found.delete('salesforce_platform');
    }

    const result = { mandatory: [], preferred: [], optional: [], mentioned: [], evidence: [] };

    for (const item of found.values()) {
        result[item.level].push(item.id);
        result.evidence.push(item);
    }

    return result;
}

/** Map the candidate's own skill names/aliases onto catalogue ids. */
export function candidateSkillIds(skills = []) {
    const ids = new Set();

    for (const skill of skills) {
        const texts = [skill.name, ...(skill.aliases || [])].filter(Boolean);

        for (const entry of SKILL_CATALOG) {
            if (texts.some(text => entry.pattern.test(text) || entry.name.toLowerCase() === String(text).toLowerCase())) {
                ids.add(entry.id);
            }
        }
    }

    // Implied skills (e.g. Batch/Queueable/Future -> Asynchronous Apex).
    for (const entry of SKILL_CATALOG) {
        if (entry.impliedBy?.some(id => ids.has(id))) ids.add(entry.id);
    }

    return ids;
}

export const skillName = id => SKILL_BY_ID[id]?.name || id;
