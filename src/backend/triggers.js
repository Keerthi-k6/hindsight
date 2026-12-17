import api from '@forge/api';
import { fetchIssue, runConflictCheck } from './service.js';

/**
 * Issue created/updated trigger. MVP behaviour is deliberately read-only:
 * look up the issue, run the deterministic conflict check, and log the result.
 * It never mutates the issue (ignoreSelf is also set in the manifest).
 */
export async function onIssue(event) {
  const key = event?.issue?.key;
  if (!key) {
    console.log('[hindsight] trigger: event without issue key, ignoring');
    return;
  }
  try {
    const issue = await fetchIssue(key, api.asApp());
    if (!issue.scope) {
      console.log(`[hindsight] ${key}: no component or scope label, skipping conflict check`);
      return;
    }
    const result = await runConflictCheck({ scope: issue.scope, text: `${issue.summary}\n${issue.description}` });
    if (result.conflicts.length > 0) {
      for (const { decision, verdict } of result.conflicts) {
        console.log(`[hindsight] ${key} (${issue.scope}): ${verdict.confidence} conflict with ${decision.id}. ${verdict.explanation}`);
      }
    } else {
      console.log(`[hindsight] ${key} (${issue.scope}): ${result.message}`);
    }
  } catch (err) {
    console.error(`[hindsight] trigger failed for ${key}: ${err.message}`);
  }
}
