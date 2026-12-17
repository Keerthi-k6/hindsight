import api, { route } from '@forge/api';
import { createEngine } from './engine.js';
import {
  adfToText,
  deriveScope,
  supersededHistory,
  evidenceFromFlat,
  freshness,
  normalizeScope,
  parsePathList,
  reviewWhenPhrase,
  sanitizeEvidence,
  summarizeDecision,
  verdictAndNextActions,
} from './match.js';
import { DEMO_DECISIONS } from './demo-story.js';
import { forgeStore } from './store.js';

/**
 * Shared service layer. Resolvers (panel/admin) and actions (Rovo agent/MCP)
 * both call into this module so behaviour is identical on every surface.
 */
export const engine = createEngine(forgeStore);

/** Context returned outside an issue view (e.g. local dev) so the panel never hard-crashes. */
export const MOCK_ISSUE = {
  issueKey: 'DEMO-1',
  summary: 'Remove the retry policy from checkout',
  description: 'Retries add latency. Drop the retry logic and fail fast.',
  components: ['payments/checkout'],
  labels: [],
  scope: 'payments/checkout',
  isMock: true,
};

/** Read an issue with the calling user's permissions. */
export async function fetchIssue(issueKey, requester = api.asUser()) {
  const res = await requester.requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,components,labels`,
  );
  if (!res.ok) throw new Error(`Could not read ${issueKey} (HTTP ${res.status}).`);
  const json = await res.json();
  const fields = json.fields ?? {};
  return {
    issueKey: json.key ?? issueKey,
    summary: fields.summary ?? '',
    description: adfToText(fields.description).trim(),
    components: (fields.components ?? []).map((c) => c.name),
    labels: fields.labels ?? [],
    scope: deriveScope(fields),
    isMock: false,
  };
}

/** Issue + current user for the panel. Guards against a missing extension context. */
export async function getIssueContext(context) {
  const accountId = context?.accountId ?? 'dev-account';
  const issueKey = context?.extension?.issue?.key;
  if (!issueKey) return { ...MOCK_ISSUE, accountId };
  try {
    return { ...(await fetchIssue(issueKey)), accountId };
  } catch (err) {
    return {
      issueKey,
      summary: '',
      description: '',
      components: [],
      labels: [],
      scope: '',
      isMock: false,
      accountId,
      error: err.message,
    };
  }
}

/**
 * Resolve the account behind a call: Forge context first, then explicit input.
 * The display name comes from the form/agent input; if absent we make a
 * best-effort lookup of the current user (needs read:jira-user, which the app
 * does not request by default) and finally fall back to the account id.
 */
export async function resolveOwner({ context, payload }) {
  const accountId =
    context?.accountId ?? context?.principal?.accountId ?? payload?.ownerAccountId ?? payload?.context?.principal?.accountId ?? '';
  let displayName = String(payload?.ownerName ?? '').trim();
  if (!displayName && context?.accountId) {
    try {
      const res = await api.asUser().requestJira(route`/rest/api/3/myself`);
      if (res.ok) displayName = String((await res.json()).displayName ?? '').trim();
    } catch {
      // lookup is optional
    }
  }
  return { accountId, displayName: displayName || accountId || 'Unknown owner' };
}

function evidenceFromPayload(payload) {
  const list = [...sanitizeEvidence(payload?.evidence), ...evidenceFromFlat(payload, 5)];
  // Single-link shape used by actions.
  if (payload?.evidenceUrl) {
    list.push(...evidenceFromFlat({ evidence1Url: payload.evidenceUrl, evidence1Label: payload.evidenceLabel }, 1));
  }
  return list;
}

function flattenEntry({ decision, verdict }) {
  const review = reviewWhenPhrase(decision);
  return {
    decisionId: decision.id,
    title: decision.title,
    scope: decision.scope,
    owner: decision.owner?.displayName,
    rationale: decision.rationale,
    evidence: decision.evidence,
    alternatives: decision.alternatives ?? [],
    guards: decision.guards ?? [],
    confidence: verdict.confidence,
    matchedOn: verdict.matchedOn,
    matchedKeywords: verdict.matchedKeywords,
    explanation: verdict.explanation,
    ...(verdict.guard ? { guard: verdict.guard } : {}),
    ...(verdict.deadOption ? { rejectedOption: verdict.deadOption } : {}),
    ...(review ? { reviewWhen: decision.reviewWhen } : {}),
    ...(decision.reviewBy ? { reviewBy: decision.reviewBy } : {}),
    ...(freshness(decision) === 'stale' ? { stale: true } : {}),
  };
}

/** Core conflict check used by resolvers, actions and the trigger. */
export async function runConflictCheck({ scope, text, filePaths = [] }) {
  const result = await engine.checkConflicts({ scope, text, filePaths });
  return result;
}

/** Conflict check for the panel: includes full decision records. */
export async function checkConflictsForIssue({ context, payload }) {
  const issue = await getIssueContext(context);
  const scope = normalizeScope(payload?.scope || issue.scope);
  if (!scope) {
    return { ok: true, scope: '', hasDecisions: false, conflicts: [], others: [], message: 'No scope set. Add a component to this issue or type a scope.' };
  }
  const text = `${issue.summary}\n${issue.description}`;
  const result = await runConflictCheck({ scope, text });
  return { ok: true, ...result };
}

export async function recordDecision({ context, payload }) {
  const owner = await resolveOwner({ context, payload });
  if (!owner.accountId && !payload?.ownerName) throw new Error('Could not determine the decision owner. Provide ownerName.');
  const decision = await engine.recordDecision({
    title: payload?.title,
    scope: payload?.scope,
    owner,
    rationale: payload?.rationale,
    evidence: evidenceFromPayload(payload),
    keywords: payload?.keywords,
    alternatives: payload?.alternatives,
    guards: payload?.guards,
    reviewWhen: payload?.reviewWhen,
    reviewBy: payload?.reviewBy,
  });
  return { ok: true, decision, message: `Recorded ${decision.id}: '${decision.title}' for scope ${decision.scope}.` };
}

export async function supersedeDecision({ context, payload }) {
  const owner = await resolveOwner({ context, payload });
  if (!owner.accountId && !payload?.ownerName) throw new Error('Could not determine the decision owner. Provide ownerName.');
  const { superseded, created } = await engine.supersedeDecision({
    decisionId: payload?.decisionId,
    newTitle: payload?.newTitle,
    newRationale: payload?.newRationale,
    reason: payload?.reason,
    owner,
    evidence: evidenceFromPayload(payload),
    keywords: payload?.keywords,
    alternatives: payload?.alternatives,
    guards: payload?.guards,
    reviewWhen: payload?.reviewWhen,
    reviewBy: payload?.reviewBy,
  });
  return {
    ok: true,
    superseded,
    created,
    message: `${superseded.id} is now superseded by ${created.id} ('${created.title}'). History is kept.`,
  };
}

export async function listDecisionsForScope({ payload }) {
  const decisions = await engine.listDecisions({
    scope: payload?.scope,
    status: payload?.status || 'active',
    query: payload?.query,
  });
  return { ok: true, scope: normalizeScope(payload?.scope), decisions };
}

export async function getAllDecisions() {
  const decisions = await engine.listAll();
  return { ok: true, decisions };
}

export async function seedDemoData() {
  const { created, skipped } = await engine.seed(DEMO_DECISIONS);
  const message =
    created.length === 0
      ? 'Demo data already present. Nothing was inserted.'
      : `Seeded ${created.length} decision${created.length === 1 ? '' : 's'}: ${created.join(', ')}.${skipped.length ? ` Skipped existing: ${skipped.join(', ')}.` : ''}`;
  return { ok: true, created, skipped, message };
}

/** Wipe every decision on this site, then re-insert the demo set. Admin page only. */
export async function resetDemoData() {
  const { deleted } = await engine.wipe();
  const { created } = await engine.seed(DEMO_DECISIONS);
  return {
    ok: true,
    deleted,
    created,
    message: `Reset complete. Removed ${deleted} stored record${deleted === 1 ? '' : 's'} and re-seeded ${created.join(', ')}.`,
  };
}

// ---------------------------------------------------------------------------
// Action-shaped (agent / MCP) variants: flat JSON with quotable strings.
// ---------------------------------------------------------------------------

export async function actionListDecisions({ payload }) {
  const { decisions } = await listDecisionsForScope({ payload });
  const scope = normalizeScope(payload?.scope);
  if (decisions.length === 0) {
    return {
      ok: true,
      count: 0,
      scope,
      decisions: [],
      message: scope
        ? `No decisions on file for scope '${scope}'.`
        : 'No decisions on file.',
    };
  }
  return {
    ok: true,
    count: decisions.length,
    scope,
    decisions: decisions.map((d) => ({
      id: d.id,
      title: d.title,
      scope: d.scope,
      status: d.status,
      owner: d.owner?.displayName,
      createdAt: d.createdAt,
      supersededBy: d.supersededBy,
      rationale: d.rationale,
      evidence: d.evidence,
      alternatives: d.alternatives ?? [],
      guards: d.guards ?? [],
      ...(d.reviewWhen ? { reviewWhen: d.reviewWhen } : {}),
      ...(d.reviewBy ? { reviewBy: d.reviewBy } : {}),
      ...(freshness(d) === 'stale' ? { stale: true } : {}),
      summary: summarizeDecision(d),
    })),
    message: `${decisions.length} decision${decisions.length === 1 ? '' : 's'} found${scope ? ` for scope '${scope}'` : ''}.`,
  };
}

export async function actionCheckConflicts({ payload }) {
  const scope = normalizeScope(payload?.scope);
  const filePaths = parsePathList(payload?.filePaths);
  let text = String(payload?.changeDescription ?? '');
  let issueNote;
  if (payload?.issueKey) {
    try {
      const issue = await fetchIssue(String(payload.issueKey).trim());
      text = `${text}\n${issue.summary}\n${issue.description}`;
    } catch (err) {
      issueNote = `Issue ${payload.issueKey} could not be read (${err.message}); only the change description was checked.`;
    }
  }
  if (!scope && filePaths.length === 0) throw new Error('Provide a scope (for example payments/checkout) or filePaths.');
  if (!text.trim() && filePaths.length === 0) throw new Error('Provide changeDescription, filePaths or a readable issueKey to check.');
  // File names carry signal too ("retry.ts"), so they are scored with the description.
  const scoredText = filePaths.length > 0 ? `${text}\n${filePaths.join(' ')}` : text;
  const result = await runConflictCheck({ scope, text: scoredText, filePaths });
  const conflicts = result.conflicts.map(flattenEntry);
  const others = result.others.map(flattenEntry);
  let guidance;
  if (!result.hasDecisions) guidance = 'No decisions on file for this scope, so there is no precedent to conflict with.';
  else if (conflicts.length > 0) {
    const top = conflicts[0];
    guidance = `Do not proceed silently. Raise this with ${top.owner} first. If the change is intended, record a replacement with supersede-decision on ${top.decisionId} and give a reason.`;
    const staleList = result.conflicts.filter(({ decision }) => freshness(decision) === 'stale');
    if (staleList.length > 0) {
      guidance += ` Note: ${staleList.map((e) => `${e.decision.id} (review by ${e.decision.reviewBy})`).join(', ')} ${staleList.length === 1 ? 'is' : 'are'} past its review date, so confirm the decision still holds before relying on it.`;
    }
  } else guidance = 'No conflicts detected. The change can proceed; mention the listed decisions as context if relevant.';
  // History matters to an agent: a clean check can simply mean the guard was replaced.
  const history = scope ? supersededHistory(await engine.listForScope(scope)) : [];
  if (history.length > 0 && conflicts.length === 0) {
    guidance += ` Note: ${history.length} earlier decision${history.length === 1 ? ' was' : 's were'} superseded in this scope (${history.map((h) => h.decisionId).join(', ')}). Check that the replacement still covers their rationale.`;
  }
  const { verdict, nextActions } = verdictAndNextActions(conflicts, others, scope);
  return {
    ok: true,
    scope,
    verdict,
    nextActions,
    hasDecisions: result.hasDecisions,
    hasConflicts: conflicts.length > 0,
    message: result.message,
    guidance,
    appliedScopes: result.appliedScopes ?? [],
    ...(filePaths.length > 0 ? { filePathsChecked: filePaths } : {}),
    conflicts,
    otherActiveDecisions: others,
    supersededInScope: history,
    ...(issueNote ? { note: issueNote } : {}),
  };
}
