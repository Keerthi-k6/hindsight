import {
  buildDecisionRecord,
  decisionNumber,
  evaluateAll,
  markSuperseded,
  matchesQuery,
  normalizeScope,
} from './match.js';

// Forge KVS keys only allow letters, digits and : . _ - # (plus whitespace), so
// a scope like "payments/checkout" must be encoded before it goes into a key.
// Every other character becomes _<hex>_ (underscore itself is encoded too, so
// the mapping stays unambiguous). Stored scopes keep their readable form.
export function encodeKeyPart(value) {
  return String(value).replace(/[^a-z0-9.-]/g, (ch) => `_${ch.codePointAt(0).toString(16)}_`);
}

export const KEYS = {
  decision: (id) => `dec#${id}`,
  index: (scope) => `idx#${encodeKeyPart(normalizeScope(scope))}`,
  counter: 'counter#dec',
};

/**
 * Decision store + conflict engine, orchestrating storage around the pure
 * functions in match.js.
 *
 * @param store  {get, set, delete, listByPrefix} (see store.js / test fake)
 * @param opts   {now: () => ISO string}
 */
export function createEngine(store, { now = () => new Date().toISOString() } = {}) {
  async function nextId() {
    const current = Number((await store.get(KEYS.counter)) ?? 0);
    const next = current + 1;
    await store.set(KEYS.counter, next);
    return `DEC-${next}`;
  }

  async function persistNew(input, createdAt) {
    const id = await nextId();
    const record = buildDecisionRecord(input, id, createdAt ?? now());
    // Write BOTH the record and the per-scope index.
    await store.set(KEYS.decision(id), record);
    const idxKey = KEYS.index(record.scope);
    const ids = (await store.get(idxKey)) ?? [];
    if (!ids.includes(id)) ids.push(id);
    await store.set(idxKey, ids);
    return record;
  }

  async function getDecision(id) {
    return (await store.get(KEYS.decision(String(id).trim().toUpperCase()))) ?? null;
  }

  async function recordDecision(input) {
    return persistNew(input);
  }

  async function supersedeDecision({ decisionId, newTitle, newRationale, reason, owner, evidence, keywords, scope }) {
    const old = await getDecision(decisionId);
    if (!old) throw new Error(`Decision ${decisionId} was not found.`);
    if (!String(reason ?? '').trim()) throw new Error('A reason is required to supersede a decision.');
    if (!String(newTitle ?? '').trim()) throw new Error('The replacement decision needs a title.');
    // Validate transition before creating anything.
    markSuperseded(old, 'pending', now());

    const created = await persistNew({
      title: newTitle,
      scope: scope || old.scope,
      owner,
      rationale: newRationale,
      evidence,
      keywords,
      supersedes: old.id,
      supersedeReason: String(reason).trim(),
    });
    const updated = markSuperseded(old, created.id, created.createdAt);
    await store.set(KEYS.decision(old.id), updated);
    return { superseded: updated, created };
  }

  async function listAll() {
    const rows = await store.listByPrefix('dec#');
    return rows.map((r) => r.value).sort((a, b) => decisionNumber(a.id) - decisionNumber(b.id));
  }

  /** Decisions for one scope via the (strongly consistent) scope index. */
  async function listForScope(scope) {
    const ids = (await store.get(KEYS.index(scope))) ?? [];
    const records = await Promise.all(ids.map((id) => store.get(KEYS.decision(id))));
    return records.filter(Boolean).sort((a, b) => decisionNumber(a.id) - decisionNumber(b.id));
  }

  /**
   * @param {{scope?: string, status?: 'active'|'superseded'|'all', query?: string}} filter
   */
  async function listDecisions({ scope, status = 'active', query } = {}) {
    const base = scope && normalizeScope(scope) ? await listForScope(scope) : await listAll();
    return base
      .filter((d) => status === 'all' || d.status === status)
      .filter((d) => matchesQuery(d, query));
  }

  /** Conflict check: scope index -> active decisions -> deterministic verdicts. */
  async function checkConflicts({ scope, text }) {
    const decisions = await listForScope(scope);
    return evaluateAll(decisions, text, scope);
  }

  /**
   * Insert seed decisions that are not on file yet (same title + scope).
   * Idempotent: a second run inserts nothing.
   */
  async function seed(seedDecisions) {
    const created = [];
    const skipped = [];
    for (const s of seedDecisions) {
      // Use the scope index (strongly consistent) rather than a prefix query.
      const inScope = await listForScope(s.scope);
      const dup = inScope.find((d) => d.title === s.title);
      if (dup) {
        skipped.push(dup.id);
        continue;
      }
      const rec = await persistNew(s, s.createdAt);
      created.push(rec.id);
    }
    return { created, skipped };
  }

  /**
   * Delete every decision, scope index and the ID counter. Used to put a
   * site back to a clean slate (e.g. between demo takes). Irreversible.
   */
  async function wipe() {
    const rows = [...(await store.listByPrefix('dec#')), ...(await store.listByPrefix('idx#'))];
    for (const { key } of rows) await store.delete(key);
    await store.delete(KEYS.counter);
    return { deleted: rows.length };
  }

  return {
    recordDecision,
    supersedeDecision,
    getDecision,
    listAll,
    listForScope,
    listDecisions,
    checkConflicts,
    seed,
    wipe,
  };
}
