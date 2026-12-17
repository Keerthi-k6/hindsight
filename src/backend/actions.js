import {
  actionCheckConflicts,
  actionListDecisions,
  recordDecision,
  seedDemoData,
  supersedeDecision,
} from './service.js';

/**
 * Forge action handlers (Rovo agent + MCP). Each receives (payload, context)
 * and returns a plain JSON object; failures come back as {ok: false, error}
 * so the calling agent can read and relay them.
 */
function wrap(fn) {
  return async (payload, context) => {
    // Inputs normally arrive flat on `payload`; tolerate an `inputs` wrapper too.
    const inputs = payload?.inputs && typeof payload.inputs === 'object' ? { ...payload, ...payload.inputs } : (payload ?? {});
    try {
      return await fn({ payload: inputs, context });
    } catch (err) {
      console.error('[hindsight] action error', err);
      return { ok: false, error: err?.message ?? 'Unexpected error' };
    }
  };
}

export const listDecisions = wrap(actionListDecisions);
export const checkConflicts = wrap(actionCheckConflicts);
export const recordDecisionAction = wrap(recordDecision);
export const supersedeDecisionAction = wrap(supersedeDecision);
export const seedDemoDataAction = wrap(seedDemoData);
