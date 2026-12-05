import salesforceCareers from './salesforceCareers.js';
import adzuna from './adzuna.js';
import jooble from './jooble.js';
import greenhouse from './greenhouse.js';
import lever from './lever.js';
import gmailAlerts from './gmailAlerts.js';

/*
 * Collector contract:
 *   name, label
 *   isEnabled(env) -> { enabled, reason? }            (may be async)
 *   fetch({ http, env, log }) -> { items, completeScopes?, partialFailures? }
 *   normalize(rawItem) -> NormalizedJob-shaped object | null (null = filtered out)
 */

export const collectors = [salesforceCareers, adzuna, jooble, greenhouse, lever, gmailAlerts];

export default collectors;
