import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createEngine, KEYS } from '../src/backend/engine.js';
import {
  adfToText,
  buildExplanation,
  classifyIssueStance,
  decisionStance,
  deriveKeywords,
  deriveScope,
  directionRelation,
  evaluateDecision,
  findDirectionVerbs,
  formatMonthYear,
  freshness,
  normalizeScope,
  parseAlternatives,
  parseKeywords,
  reviewWhenPhrase,
  sanitizeEvidence,
  scoreOverlap,
  stem,
  titleTokens,
  tokenize,
} from '../src/backend/match.js';
import { SEED_DECISIONS } from '../src/backend/seed-data.js';
import { createFakeStore } from './helpers.js';

const MARIA = { accountId: 'acc-maria', displayName: 'Maria Chen' };
const RETRY_DECISION = SEED_DECISIONS[0];

function makeEngine() {
  const store = createFakeStore();
  let tick = 0;
  const engine = createEngine(store, { now: () => new Date(Date.UTC(2026, 2, 14, 10, 0, tick++)).toISOString() });
  return { store, engine };
}

describe('normalisation and tokenising', () => {
  it('normalizes scope: lowercase, trim, collapse spaces', () => {
    assert.equal(normalizeScope('  Payments/Checkout  '), 'payments/checkout');
    assert.equal(normalizeScope('Data   Storage'), 'data storage');
    assert.equal(normalizeScope(undefined), '');
  });

  it('stems plural and verb forms to a common root', () => {
    assert.equal(stem('retries'), stem('retry'));
    assert.equal(stem('retrying'), stem('retry'));
    assert.equal(stem('migrating'), stem('migrate'));
    assert.equal(stem('services'), stem('service'));
  });

  it('expands contractions and phrases', () => {
    assert.deepEqual(tokenize("Don't turn off retries"), ['do', 'not', 'disable', 'retries']);
    assert.ok(tokenize('get rid of the retry policy').includes('remove'));
  });

  it('parses keywords from strings and arrays, deduplicated and lowercased', () => {
    assert.deepEqual(parseKeywords('Checkout, retry ,RETRY;Circuit  Breaker'), ['checkout', 'retry', 'circuit breaker']);
    assert.deepEqual(parseKeywords(['A', 'a', ' b ']), ['a', 'b']);
  });

  it('derives keywords from the title when none are supplied', () => {
    assert.deepEqual(deriveKeywords('Keep 3 retries on checkout', ''), ['retries', 'checkout']);
    assert.deepEqual(deriveKeywords('anything', 'x, y'), ['x', 'y']);
  });

  it('extracts significant title terms (no stopwords, numbers or directional verbs)', () => {
    assert.deepEqual(titleTokens('Keep 3 retries on checkout'), ['retries', 'checkout']);
    assert.deepEqual(titleTokens('No PII to third-party analytics'), ['pii', 'third', 'party', 'analytics']);
  });
});

describe('decision lifecycle', () => {
  let engine;
  let store;
  beforeEach(() => {
    ({ engine, store } = makeEngine());
  });

  it('creates sequential ids and writes both the record and the scope index', async () => {
    const a = await engine.recordDecision({ title: 'Keep 3 retries on checkout', scope: 'Payments/Checkout', owner: MARIA, rationale: 'INC-17' });
    const b = await engine.recordDecision({ title: 'Use Postgres', scope: 'data/storage', owner: MARIA, rationale: 'ACID' });
    assert.equal(a.id, 'DEC-1');
    assert.equal(b.id, 'DEC-2');
    assert.equal(a.status, 'active');
    assert.equal(a.scope, 'payments/checkout');
    assert.equal(a.supersededBy, null);
    assert.ok(store.map.has('dec#DEC-1'));
    assert.deepEqual(store.map.get(KEYS.index('payments/checkout')), ['DEC-1']);
    assert.equal(store.map.get('counter#dec'), 2);
  });

  it('stores the full record shape', async () => {
    const d = await engine.recordDecision({
      title: 'Keep 3 retries on checkout',
      scope: 'payments/checkout',
      owner: MARIA,
      rationale: 'INC-17',
      evidence: [
        { url: 'https://example.com/a', label: 'A' },
        { url: 'javascript:alert(1)', label: 'bad' },
        { url: 'https://example.com/b' },
      ],
      keywords: 'checkout, retry',
    });
    assert.deepEqual(Object.keys(d).sort(), [
      'alternatives', 'createdAt', 'evidence', 'guards', 'id', 'keywords', 'owner', 'rationale',
      'reviewBy', 'reviewWhen', 'scope', 'status', 'supersedeReason',
      'supersededAt', 'supersededBy', 'supersedes', 'title',
    ]);
    assert.deepEqual(d.evidence, [
      { url: 'https://example.com/a', label: 'A' },
      { url: 'https://example.com/b', label: 'https://example.com/b' },
    ]);
    assert.deepEqual(d.keywords, ['checkout', 'retry']);
  });

  it('rejects decisions without a title or scope', async () => {
    await assert.rejects(engine.recordDecision({ title: '', scope: 'x', owner: MARIA }), /title/);
    await assert.rejects(engine.recordDecision({ title: 'x', scope: '  ', owner: MARIA }), /scope/);
  });

  it('supersedes: old record is marked, new one is created and linked, history is kept', async () => {
    const old = await engine.recordDecision({ title: 'Keep 3 retries on checkout', scope: 'payments/checkout', owner: MARIA, rationale: 'INC-17' });
    const { superseded, created } = await engine.supersedeDecision({
      decisionId: old.id,
      newTitle: '0 retries on checkout, rely on circuit breaker',
      newRationale: 'Retry storms',
      reason: 'Retry storm postmortem',
      owner: MARIA,
    });
    assert.equal(superseded.status, 'superseded');
    assert.equal(superseded.supersededBy, created.id);
    assert.ok(superseded.supersededAt);
    assert.equal(created.status, 'active');
    assert.equal(created.supersedes, old.id);
    assert.equal(created.supersedeReason, 'Retry storm postmortem');
    assert.equal(created.scope, 'payments/checkout');

    assert.equal((await engine.getDecision(old.id)).status, 'superseded');
    assert.deepEqual(store.map.get(KEYS.index('payments/checkout')), ['DEC-1', 'DEC-2']);
    assert.deepEqual((await engine.listDecisions({ scope: 'payments/checkout' })).map((d) => d.id), ['DEC-2']);
    assert.deepEqual((await engine.listDecisions({ scope: 'payments/checkout', status: 'all' })).map((d) => d.id), ['DEC-1', 'DEC-2']);
  });

  it('refuses to supersede twice, without a reason, or an unknown id', async () => {
    const old = await engine.recordDecision({ title: 'Keep 3 retries on checkout', scope: 'payments/checkout', owner: MARIA });
    await assert.rejects(engine.supersedeDecision({ decisionId: 'DEC-99', newTitle: 'x', reason: 'r', owner: MARIA }), /not found/);
    await assert.rejects(engine.supersedeDecision({ decisionId: old.id, newTitle: 'x', reason: '  ', owner: MARIA }), /reason/);
    await engine.supersedeDecision({ decisionId: old.id, newTitle: 'new', reason: 'r', owner: MARIA });
    await assert.rejects(engine.supersedeDecision({ decisionId: old.id, newTitle: 'again', reason: 'r', owner: MARIA }), /already superseded/);
    // The failed attempts must not have created stray decisions.
    assert.equal((await engine.listAll()).length, 2);
  });

  it('lists all decisions in numeric order (DEC-10 after DEC-2)', async () => {
    for (let i = 0; i < 11; i += 1) {
      await engine.recordDecision({ title: `Decision number ${i}`, scope: 'misc', owner: MARIA });
    }
    const ids = (await engine.listAll()).map((d) => d.id);
    assert.equal(ids[1], 'DEC-2');
    assert.equal(ids[10], 'DEC-11');
  });

  it('filters by free-text query', async () => {
    await engine.seed(SEED_DECISIONS);
    const hits = await engine.listDecisions({ query: 'postgres database' });
    assert.deepEqual(hits.map((d) => d.title), ['Use Postgres for transactional data']);
    assert.equal((await engine.listDecisions({ query: 'kubernetes' })).length, 0);
  });

  it('seed is idempotent', async () => {
    const first = await engine.seed(SEED_DECISIONS);
    assert.deepEqual(first.created, ['DEC-1', 'DEC-2', 'DEC-3']);
    assert.deepEqual(first.skipped, []);
    const second = await engine.seed(SEED_DECISIONS);
    assert.deepEqual(second.created, []);
    assert.deepEqual(second.skipped, ['DEC-1', 'DEC-2', 'DEC-3']);
    assert.equal((await engine.listAll()).length, 3);
    assert.equal((await engine.getDecision('DEC-1')).createdAt, '2026-03-14T10:00:00.000Z');
  });
});

describe('keyword matching', () => {
  const decision = { ...RETRY_DECISION, id: 'DEC-1', status: 'active' };

  it('matches keywords on word boundaries, case-insensitively, across inflections', () => {
    const o = scoreOverlap(decision, 'RETRYING the Checkout call');
    assert.ok(o.matchedKeywords.includes('retry'));
    assert.ok(o.matchedKeywords.includes('checkout'));
  });

  it('does not match substrings inside other words', () => {
    const o = scoreOverlap(decision, 'The checkoutable widget has a retryless design');
    assert.deepEqual(o.matchedKeywords, []);
  });

  it('matches multi-word keywords as phrases', () => {
    assert.deepEqual(scoreOverlap(decision, 'add a Circuit Breaker').matchedKeywords, ['circuit breaker']);
    assert.deepEqual(scoreOverlap(decision, 'the circuit has a breaker').matchedKeywords, []);
  });

  it('computes keyword and title fractions', () => {
    const o = scoreOverlap(decision, 'remove the retry policy from checkout');
    assert.equal(o.titleScore, 1);
    assert.ok(Math.abs(o.keywordScore - 3 / 6) < 1e-9); // checkout, retry, retries
  });
});

describe('direction heuristics', () => {
  it('derives decision stance from the title', () => {
    assert.equal(decisionStance('Keep 3 retries on checkout'), 'require');
    assert.equal(decisionStance('Use Postgres for transactional data'), 'require');
    assert.equal(decisionStance('No PII to third-party analytics'), 'prohibit');
    assert.equal(decisionStance('Checkout retries 3x before failing'), 'require');
  });

  it('finds directional verbs and handles negation', () => {
    const verbs = findDirectionVerbs(tokenize('do not remove the retries'));
    assert.equal(verbs[0].category, 'keep');
    assert.equal(verbs[0].negated, true);
    assert.equal(findDirectionVerbs(tokenize('no longer keep retries'))[0].category, 'remove');
  });

  it('picks the verb nearest to the matched term', () => {
    const tokens = tokenize('Keep the retries but remove verbose logging');
    const retriesAt = tokens.indexOf('retries');
    assert.equal(classifyIssueStance(tokens, [retriesAt]).stance, 'keep');
  });

  it('ignores verbs that are far from any matched term', () => {
    const tokens = tokenize(`Remove ${'filler '.repeat(20)} checkout`);
    assert.equal(classifyIssueStance(tokens, [tokens.indexOf('checkout')]).stance, 'neutral');
  });

  it('maps stance pairs to opposing, aligned or neutral', () => {
    assert.equal(directionRelation('require', 'remove'), 'opposing');
    assert.equal(directionRelation('require', 'change'), 'opposing');
    assert.equal(directionRelation('require', 'keep'), 'aligned');
    assert.equal(directionRelation('require', 'add'), 'neutral');
    assert.equal(directionRelation('prohibit', 'add'), 'opposing');
    assert.equal(directionRelation('prohibit', 'remove'), 'aligned');
    assert.equal(directionRelation('require', 'neutral'), 'neutral');
  });

  it('a removal proposal against a keep decision is high confidence', () => {
    const v = evaluateDecision({ ...RETRY_DECISION, id: 'DEC-1', status: 'active' }, 'Remove the retry policy from checkout');
    assert.equal(v.conflicts, true);
    assert.equal(v.confidence, 'high');
    assert.equal(v.direction.relation, 'opposing');
    assert.equal(v.direction.issue, 'remove');
  });

  it('a change proposal conflicts too, but a neutral mention is lower confidence', () => {
    const d = { ...RETRY_DECISION, id: 'DEC-1', status: 'active' };
    assert.equal(evaluateDecision(d, 'Reduce the retry count at checkout to 1').confidence, 'high');
    const neutral = evaluateDecision(d, 'Dashboard for checkout retry metrics');
    assert.equal(neutral.conflicts, true);
    assert.equal(neutral.confidence, 'medium');
    assert.equal(neutral.direction.relation, 'neutral');
  });

  it('a proposal to keep the behavior is not a conflict', () => {
    const v = evaluateDecision({ ...RETRY_DECISION, id: 'DEC-1', status: 'active' }, 'Do not remove retries from checkout; keep the retry policy');
    assert.equal(v.conflicts, false);
    assert.equal(v.direction.relation, 'aligned');
    assert.match(v.explanation, /consistent with active decision DEC-1/);
  });

  it('prohibition decisions conflict with an "add" proposal', () => {
    const pii = { ...SEED_DECISIONS[2], id: 'DEC-3', status: 'active' };
    const bad = evaluateDecision(pii, 'Send customer emails to Mixpanel analytics');
    assert.equal(bad.conflicts, true);
    assert.equal(bad.direction.relation, 'opposing');
    const good = evaluateDecision(pii, 'Remove email addresses from analytics events');
    assert.equal(good.conflicts, false);
    assert.equal(good.direction.relation, 'aligned');
  });

  it('unrelated text produces no overlap and no conflict', () => {
    const v = evaluateDecision({ ...RETRY_DECISION, id: 'DEC-1', status: 'active' }, 'Remove the legacy banner from the search page');
    assert.equal(v.conflicts, false);
    assert.equal(v.relevance, 'none');
    assert.deepEqual(v.matchedKeywords, []);
  });

  it('a single non-title keyword is too weak to flag', () => {
    const v = evaluateDecision({ ...RETRY_DECISION, id: 'DEC-1', status: 'active' }, 'Remove payment banner');
    assert.equal(v.conflicts, false);
  });
});

describe('conflict detection (SPEC demo scenario)', () => {
  let engine;
  beforeEach(async () => {
    ({ engine } = makeEngine());
    await engine.seed(SEED_DECISIONS);
  });

  it('remove retry policy on payments/checkout conflicts with DEC-1', async () => {
    const res = await engine.checkConflicts({ scope: 'Payments/Checkout', text: 'Remove the retry policy from checkout' });
    assert.equal(res.hasDecisions, true);
    assert.equal(res.conflicts.length, 1);
    const { decision, verdict } = res.conflicts[0];
    assert.equal(decision.id, 'DEC-1');
    assert.equal(verdict.conflicts, true);
    assert.equal(verdict.confidence, 'high');
    assert.deepEqual(verdict.matchedKeywords, ['checkout', 'retry', 'retries']);
    assert.match(res.message, /1 active decision may conflict/);
  });

  it('uses issue summary plus description text', async () => {
    const text = 'Speed up payments\nRetries add latency. Drop the retry logic at checkout.';
    const res = await engine.checkConflicts({ scope: 'payments/checkout', text });
    assert.equal(res.conflicts[0].decision.id, 'DEC-1');
  });

  it('negative control: the same change in a different scope has no conflict', async () => {
    const res = await engine.checkConflicts({ scope: 'search', text: 'Remove the retry policy from checkout' });
    assert.deepEqual(res.conflicts, []);
    assert.deepEqual(res.others, []);
    assert.equal(res.hasDecisions, false);
    assert.equal(res.message, 'No decisions on file for this scope.');
  });

  it('negative control: an unrelated change in the same scope is not flagged', async () => {
    const res = await engine.checkConflicts({ scope: 'payments/checkout', text: 'Update the footer copyright year' });
    assert.equal(res.conflicts.length, 0);
    assert.equal(res.others.length, 1);
  });

  it('after superseding, the old warning clears and the new decision governs', async () => {
    await engine.supersedeDecision({
      decisionId: 'DEC-1',
      newTitle: '0 retries on checkout, rely on circuit breaker',
      newRationale: 'Retry storms amplified the gateway outage',
      reason: 'Retry storm postmortem',
      owner: MARIA,
      keywords: 'checkout, retry, retries, circuit breaker',
    });
    const retryChange = await engine.checkConflicts({ scope: 'payments/checkout', text: 'Remove the retry policy from checkout' });
    // Superseded DEC-1 no longer warns; the new decision is the only active one in scope.
    assert.ok(!retryChange.conflicts.some((e) => e.decision.id === 'DEC-1'));
    assert.ok(!retryChange.others.some((e) => e.decision.id === 'DEC-1'));
    assert.equal(retryChange.conflicts[0].decision.id, 'DEC-4');
  });

  it('only active decisions are evaluated; all-superseded means no decisions on file', async () => {
    await engine.supersedeDecision({ decisionId: 'DEC-2', newTitle: 'Use MySQL', reason: 'r', owner: MARIA });
    await engine.supersedeDecision({ decisionId: 'DEC-4', newTitle: 'Use SQLite', reason: 'r', owner: MARIA });
    const res = await engine.checkConflicts({ scope: 'data/storage', text: 'Migrate orders to MongoDB' });
    assert.ok(!res.conflicts.some((e) => e.decision.id === 'DEC-2'));
  });

  it('orders conflicts by confidence', async () => {
    await engine.recordDecision({
      title: 'Checkout page uses the design system',
      scope: 'payments/checkout',
      owner: MARIA,
      keywords: 'checkout, design system',
    });
    const res = await engine.checkConflicts({ scope: 'payments/checkout', text: 'Remove the retry policy from checkout' });
    assert.equal(res.conflicts[0].decision.id, 'DEC-1');
  });
});

describe('explanation template', () => {
  const decision = { ...RETRY_DECISION, id: 'DEC-42', status: 'active' };

  it('names the decision, title, owner and month for a conflict', () => {
    const v = evaluateDecision(decision, 'Remove the retry policy from checkout');
    assert.equal(
      v.explanation,
      "This issue proposes removing or disabling checkout retry behavior, which conflicts with active decision DEC-42 ('Keep 3 retries on checkout', Maria, Mar 2026). Matched terms: checkout, retry, retries. Confidence: high. Talk to Maria or supersede the decision before proceeding.",
    );
  });

  it('is deterministic', () => {
    const a = evaluateDecision(decision, 'Disable retries at checkout');
    const b = evaluateDecision(decision, 'Disable retries at checkout');
    assert.deepEqual(a, b);
  });

  it('has a distinct template for aligned, unrelated and weak cases', () => {
    const base = { decision, conflicts: false, confidence: 'low', stance: { stance: 'neutral' } };
    assert.match(buildExplanation({ ...base, relation: 'aligned', matchedKeywords: ['retry'] }), /consistent with/);
    assert.match(buildExplanation({ ...base, relation: 'neutral', matchedKeywords: [] }), /shares no terms/);
    assert.match(buildExplanation({ ...base, relation: 'neutral', matchedKeywords: ['payment'] }), /too weak to flag/);
  });

  it('formats dates in UTC', () => {
    assert.equal(formatMonthYear('2026-03-14T10:00:00.000Z'), 'Mar 2026');
    assert.equal(formatMonthYear('garbage'), 'unknown date');
  });
});

describe('jira helpers', () => {
  it('flattens ADF to text', () => {
    const adf = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Drop the' }, { type: 'text', text: ' retry logic' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'at checkout' }] },
      ],
    };
    assert.match(adfToText(adf), /Drop the retry logic\s+at checkout/);
    assert.equal(adfToText(null), '');
  });

  it('derives scope from component, then scope label', () => {
    assert.equal(deriveScope({ components: [{ name: 'Payments/Checkout' }] }), 'payments/checkout');
    assert.equal(deriveScope({ components: [], labels: ['x', 'scope:Search'] }), 'search');
    assert.equal(deriveScope({}), '');
  });

  it('sanitizes evidence to http(s) links only', () => {
    assert.deepEqual(sanitizeEvidence([{ url: 'ftp://x' }, { url: 'https://ok.example', label: 'ok' }]), [
      { url: 'https://ok.example', label: 'ok' },
    ]);
    assert.deepEqual(sanitizeEvidence('nope'), []);
  });
});

describe('storage keys', () => {
  it('only produces keys Forge KVS accepts, even for scopes with slashes and symbols', async () => {
    const { FORGE_KEY_PATTERN } = await import('./helpers.js');
    for (const scope of ['payments/checkout', 'Search Service!', 'data/storage', 'a_b', 'caf\u00e9/\u2603']) {
      assert.match(KEYS.index(scope), FORGE_KEY_PATTERN, scope);
    }
  });

  it('keeps different scopes on different keys', () => {
    assert.notEqual(KEYS.index('payments/checkout'), KEYS.index('payments_checkout'));
    assert.notEqual(KEYS.index('a/b'), KEYS.index('a-b'));
  });
});

/** Build a record through buildDecisionRecord without an engine/store. */
async function buildRawDecision(input) {
  const { buildDecisionRecord } = await import('../src/backend/match.js');
  return buildDecisionRecord(
    { title: input.title ?? 'Keep 3 retries on checkout', scope: 'payments/checkout', owner: MARIA, rationale: 'r', ...input },
    'DEC-1',
    '2026-03-14T10:00:00.000Z',
  );
}

describe('rejected alternatives and review conditions', () => {
  it('parses alternatives from a per-line string and caps the list', () => {
    assert.deepEqual(parseAlternatives('MongoDB: drift in pilot\n DynamoDB \n\n: no reason\nplain option'), [
      { option: 'MongoDB', reason: 'drift in pilot' },
      { option: 'DynamoDB', reason: '' },
      { option: 'plain option', reason: '' },
    ]);
    assert.deepEqual(parseAlternatives([{ option: 'A', reason: 'r' }, { option: '', reason: 'x' }]), [
      { option: 'A', reason: 'r' },
    ]);
    assert.deepEqual(parseAlternatives(undefined), []);
    assert.equal(parseAlternatives(Array.from({ length: 8 }, (_, i) => ({ option: `o${i}` }))).length, 5);
  });

  it('accepts well-formed review dates and stores conditions as text', async () => {
    const { engine } = makeEngine();
    const d = await engine.recordDecision({
      title: 'Keep 3 retries on checkout',
      scope: 'payments/checkout',
      owner: MARIA,
      rationale: 'INC-17',
      alternatives: 'Circuit breaker alone: did not cover short blips',
      reviewWhen: 'after the Q3 load test',
      reviewBy: '2026-06-30',
    });
    assert.deepEqual(d.alternatives, [{ option: 'Circuit breaker alone', reason: 'did not cover short blips' }]);
    assert.equal(d.reviewWhen, 'after the Q3 load test');
    assert.equal(d.reviewBy, '2026-06-30');
  });

  it('drops malformed review dates and keeps old records readable without the new fields', async () => {
    const d = await buildRawDecision({ reviewBy: '30/06/2026', reviewWhen: '   ' });
    assert.equal(d.reviewBy, '');
    assert.equal(d.reviewWhen, '');
  });

  it('freshness: past review date means stale, future or none means fresh, superseded is never stale', () => {
    const base = { status: 'active' };
    assert.equal(freshness({ ...base, reviewBy: '2026-01-01' }, '2026-12-17T00:00:00.000Z'), 'stale');
    assert.equal(freshness({ ...base, reviewBy: '2027-01-01' }, '2026-12-17T00:00:00.000Z'), 'fresh');
    assert.equal(freshness({ ...base }, '2026-12-17T00:00:00.000Z'), 'fresh');
    assert.equal(freshness({ status: 'superseded', reviewBy: '2020-01-01' }, '2026-12-17T00:00:00.000Z'), 'fresh');
  });

  it('reviewWhenPhrase renders only when a condition exists', () => {
    assert.equal(reviewWhenPhrase({ reviewWhen: 'after the audit' }), 'Revisit when: after the audit');
    assert.equal(reviewWhenPhrase({}), '');
  });

  it('summarizeDecision includes rejected alternatives and review conditions for agents', async () => {
    const { summarizeDecision } = await import('../src/backend/match.js');
    const s = summarizeDecision({
      id: 'DEC-1',
      title: 'Keep 3 retries on checkout',
      scope: 'payments/checkout',
      status: 'active',
      owner: MARIA,
      createdAt: '2026-03-14T10:00:00.000Z',
      rationale: 'INC-17',
      alternatives: [{ option: 'Fail fast', reason: 'dropped orders' }],
      reviewWhen: 'after the Q3 load test',
      reviewBy: '2026-06-30',
      evidence: [],
    });
    assert.match(s, /Rejected: Fail fast \(dropped orders\)/);
    assert.match(s, /Review when: after the Q3 load test \(date 2026-06-30\)/);
  });
});

describe('wipe', () => {
  it('removes every decision, index and the counter, and seeding restarts at DEC-1', async () => {
    const store = createFakeStore();
    const engine = createEngine(store);
    await engine.seed(SEED_DECISIONS);
    await engine.supersedeDecision({
      decisionId: 'DEC-1',
      newTitle: 'Replacement',
      newRationale: 'Because',
      reason: 'Changed our mind',
      owner: { accountId: 'a', displayName: 'A' },
    });
    const { deleted } = await engine.wipe();
    assert.ok(deleted >= 5);
    assert.equal(store.map.size, 0);
    assert.deepEqual(await engine.listAll(), []);
    const { created } = await engine.seed(SEED_DECISIONS);
    assert.deepEqual(created, ['DEC-1', 'DEC-2', 'DEC-3']);
  });
});

describe('superseded history', () => {
  it('lists superseded decisions in a scope and skips active ones', async () => {
    const { supersededHistory } = await import('../src/backend/match.js');
    const engine = createEngine(createFakeStore());
    await engine.seed(SEED_DECISIONS);
    await engine.supersedeDecision({
      decisionId: 'DEC-1',
      newTitle: 'talk',
      newRationale: 'talk',
      reason: 'test',
      owner: { accountId: 'a', displayName: 'A' },
    });
    const history = supersededHistory(await engine.listForScope('payments/checkout'));
    assert.equal(history.length, 1);
    assert.equal(history[0].decisionId, 'DEC-1');
    assert.equal(history[0].supersededBy, 'DEC-4');
    assert.match(history[0].rationale, /INC-17/);
    assert.deepEqual(supersededHistory(await engine.listForScope('analytics')), []);
  });
});
