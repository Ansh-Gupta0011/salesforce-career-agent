/*
 * Hand-labelled expected experience for the real Salesforce India JDs in
 * real-salesforce-jds.json. Shared by the unit tests and the LLM evaluation
 * script (npm run llm:eval).
 */

// id: [overallMinYears, salesforceMinYears | undefined (not asserted)]
export const LABELS = {
    JR326098: [10],            // 10-15 yrs leading SF consulting; 5+ people mgmt
    JR335227: [6],             // 6–8 years system development
    JR340233: [18],
    JR342430: [6],
    JR343709: [15],
    JR344397: [18],            // 18+ SF consulting, 8+ people mgmt
    JR344881: [15],
    JR352696: [7],
    JR353553: [9, 4],          // 9+ industry, mandatory 4+ hands-on Marketing Cloud
    JR354838: [10],            // 10+ total; 5+ Flask; preferred 3+ DevOps ignored
    JR357464: [10],            // 10+ dev; 2+ client-facing
    JR357535: [5, 5],          // Minimum of 5 years working with Salesforce
    JR357552: [8],
    JR358801: [9, 6],          // 9-14 yrs CRM, minimum 6 on Salesforce
    JR359261: [2],
    JR360447: [10],            // ignores "Release Notes (3x/year)"
    JR362536: [5],
    JR362712: [15],
    JR363667: [9, 6],
    JR363188: [1],             // "at least 1 year"
    JR363642: [10],            // 10-15+ total; 5+ management
    JR363804: [8],             // "8-12years" (no space)
    JR364303: [3],
    JR364939: [3],
    JR364815: [3],             // "3 to 8+ years"
    JR365354: [10],            // 10–16; 5+ hands-on; "4+ concurrent release streams" ignored
    JR365427: [7],             // 3+ managing, 7+ overall
    JR365439: [8],             // 8–10+
    JR363903: [10],
    JR347355: [6],
    JR362083: [5, 5],          // 5–8 hands-on Marketing Cloud
    JR358505: [5],             // spec example: 5+ tech dev, 3+ client-facing -> 5
    JR364417: [6, 2],          // 2+ hands-on SF, 6+ Lead Developer overall
    JR361950: [7, 2],          // spec example: 2+ hands-on SF, 7+ overall -> 7
    JR360365: [5, 5],          // spec example: 5–8 SF delivery, 3+ MC config -> 5
    JR346342: [6],
    JR334959: [2],
    JR356515: [null],          // no experience requirement stated -> Unverified
    JR368159: [3]              // "Minimum 3+ years of experience."
};
