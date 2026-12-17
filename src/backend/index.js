import Resolver from '@forge/resolver';
import {
  checkConflictsForIssue,
  getAllDecisions,
  getIssueContext,
  listDecisionsForScope,
  recordDecision,
  resetDemoData,
  seedDemoData,
  supersedeDecision,
} from './service.js';

const resolver = new Resolver();

/** Turn thrown errors into a structured result the UI can show. */
function safe(fn) {
  return async (req) => {
    try {
      return await fn(req);
    } catch (err) {
      console.error('[hindsight] resolver error', err);
      return { ok: false, error: err?.message ?? 'Unexpected error' };
    }
  };
}

resolver.define('getIssueContext', safe(async ({ context }) => ({ ok: true, ...(await getIssueContext(context)) })));
resolver.define('listDecisionsForScope', safe(listDecisionsForScope));
resolver.define('getAllDecisions', safe(getAllDecisions));
resolver.define('recordDecision', safe(recordDecision));
resolver.define('supersedeDecision', safe(supersedeDecision));
resolver.define('checkConflictsForIssue', safe(checkConflictsForIssue));
resolver.define('seedDemoData', safe(seedDemoData));
resolver.define('resetDemoData', safe(resetDemoData));

export const handler = resolver.getDefinitions();
