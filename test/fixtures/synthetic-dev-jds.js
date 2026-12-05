/*
 * SYNTHETIC job descriptions for the positive paths the real Salesforce
 * Careers feed doesn't contain (it has no junior/mid Salesforce developer
 * openings in India right now). Written in the style of typical Indian
 * Salesforce developer postings. Replace/extend with real Naukri/LinkedIn
 * JDs as they are collected.
 */

export const syntheticJds = [
    {
        id: 'SYN-STRONG-JAIPUR',
        expected: { recommendation: 'Strong Match', role: 'Salesforce Developer', overall: 1 },
        title: 'Salesforce Developer',
        location: 'Jaipur, Rajasthan',
        workMode: 'Onsite',
        description: `About Us
We are a Salesforce consulting partner founded over 12 years ago.
Key Responsibilities
• Develop Apex classes, Apex triggers and batch jobs following best practices.
• Build Lightning Web Components (LWC) and maintain Aura components.
• Write SOQL queries and integrate external systems using REST APIs.
• Automate business processes with Salesforce Flow.
Requirements
• 1-3 years of hands-on Salesforce development experience.
• Strong knowledge of Apex, LWC, SOQL and JavaScript.
• Experience with Git and deployments using change sets.
Nice to have
• Platform Developer I certification.
• Exposure to Experience Cloud.`
    },
    {
        id: 'SYN-POSSIBLE-REMOTE',
        expected: { recommendation: 'Possible Match', role: 'Salesforce Developer', overall: 3 },
        title: 'Salesforce Developer',
        location: 'Remote, India',
        workMode: 'Remote',
        description: `Responsibilities:
Design and develop custom solutions using Apex, Lightning Web Components and SOQL.
Integrate Salesforce with third-party systems via REST API.
Requirements:
• 3+ years of experience in Salesforce development.
• Hands-on experience with Batch Apex, Queueable Apex and triggers.
• Good understanding of Salesforce Flow and Visualforce.
Preferred:
• Platform Developer II certification
• Experience with Salesforce DX and CI/CD.`
    },
    {
        id: 'SYN-STRETCH-BANGALORE',
        expected: { recommendation: 'Stretch Role', role: 'Salesforce Developer', overall: 4 },
        title: 'Senior Salesforce Developer',
        location: 'Bengaluru, Karnataka',
        workMode: 'Hybrid',
        description: `What you'll do
- Build scalable Apex services and LWC user interfaces.
- Own integrations using REST and SOAP APIs and Platform Events.
What you bring
- 4-6 years of Salesforce development experience.
- Expertise in Apex, LWC, SOQL, asynchronous Apex.
- Experience with Copado or Gearset is a plus.`
    },
    {
        id: 'SYN-NS-EXPERIENCE',
        expected: { recommendation: 'Not Suitable', role: 'Salesforce Developer', overall: 7 },
        title: 'Salesforce Developer',
        location: 'Jaipur',
        description: `Requirements
• 7+ years of experience in Salesforce development with Apex and LWC.
• Strong SOQL and integration experience.`
    },
    {
        id: 'SYN-NS-ARCHITECT',
        expected: { recommendation: 'Not Suitable', role: 'Salesforce Architect', overall: 2 },
        title: 'Junior Salesforce Architect',
        location: 'Jaipur',
        description: 'Requirements\n• 2+ years Apex and LWC experience.\n• Design solutions on the Salesforce platform.'
    },
    {
        id: 'SYN-NS-JAVA',
        expected: { recommendation: 'Not Suitable', role: 'Non-Salesforce Role', overall: 2 },
        title: 'Java Developer',
        location: 'Jaipur',
        description: 'Requirements\n• 2+ years Java and Spring Boot.\n• Our sales team uses Salesforce CRM.'
    },
    {
        id: 'SYN-NS-PEOPLE-MGMT',
        expected: { recommendation: 'Not Suitable', overall: 2 },
        title: 'Salesforce Developer Team Lead',
        location: 'Remote',
        workMode: 'Remote',
        description: 'Requirements\n• 2+ years Apex and LWC development experience.\n• 2+ years of people management experience with direct reports.'
    },
    {
        id: 'SYN-SENIOR-UNVERIFIED',
        expected: { recommendation: 'Stretch Role', role: 'Salesforce Developer', overall: null },
        title: 'Senior Salesforce Developer',
        location: 'Jaipur',
        description: 'Responsibilities\n• Develop Apex, LWC and SOQL based solutions.\n• Build REST integrations and Salesforce Flows.'
    },
    {
        id: 'SYN-SNIPPET',
        expected: { recommendation: 'Possible Match', overall: null },
        title: 'Salesforce LWC Developer',
        location: 'Remote',
        workMode: 'Remote',
        descriptionComplete: false,
        description: 'Looking for an LWC developer with Apex and SOQL…'
    },
    {
        id: 'SYN-NAUKRI-FIELD',
        expected: { recommendation: 'Strong Match', overall: 2 },
        title: 'Salesforce Developer',
        location: 'Ajmer',
        experience: '2-5 Yrs',
        description: 'Key skills: Apex, LWC, SOQL, Triggers, REST API, JavaScript. Develop and deploy Salesforce customizations.'
    }
];
