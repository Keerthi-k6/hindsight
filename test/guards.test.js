import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createEngine } from '../src/backend/engine.js';
import {
  evaluateAll,
  evaluateDecision,
  matchGuards,
  matchRejectedAlternatives,
  parseGuards,
  parsePathList,
  scopeChain,
  scopesForPaths,
  verdictAndNextActions,
} from '../src/backend/match.js';
import { SEED_DECISIONS } from '../src/backend/seed-data.js';
import { createFakeStore } from './helpers.js';

const MARIA = { accountId: 'acc-maria', displayName: 'Maria Chen' };
const POSTGRES = { ...SEED_DECISIONS[1], id: 'DEC-2', status: 'active' };

function makeEngine() {
  const store = createFakeStore();
  let tick = 0;
  const engine = createEngine(store, { now: () => new Date(Date.UTC(2026, 2, 14, 10, 0, tick++)).toISOString() });
  return { store, engine };
}

/** An inline decision fixture; override any field. No dependence on seed guards. */
function decision(over = {}) {
  return {
    id: 'DEC-1',
    status: 'active',
    title: 'Keep 3 retries on checkout',
    scope: 'payments/checkout',
    owner: MARIA,
    rationale: 'INC-17',
    evidence: [],
    keywords: ['checkout', 'retry', 'retries'],
    alternatives: [],
    guards: [],
    reviewWhen: '',
    reviewBy: '',
    createdAt: '2026-03-14T10:00:00.000Z',
    supersedes: null,
    supersededBy: null,
    ...over,
  };
}

const patterns = (hits) => hits.map((h) => h.pattern);

describe('scopeChain', () => {
  it('returns the scope followed by each parent, nearest first', () => {
    assert.deepEqual(scopeChain('payments/checkout'), ['payments/checkout', 'payments']);
    assert.deepEqual(scopeChain('a/b/c'), ['a/b/c', 'a/b', 'a']);
  });

  it('normalizes case and handles single-segment and empty scopes', () => {
    assert.deepEqual(scopeChain('Search'), ['search']);
    assert.deepEqual(scopeChain(''), []);
  });
});

describe('parsePathList', () => {
  it('splits on newlines, commas and semicolons and trims', () => {
    assert.deepEqual(parsePathList('src/a.js,\n src/b.js ; src/c.js'), ['src/a.js', 'src/b.js', 'src/c.js']);
  });

  it('converts backslashes, strips a leading ./ and dedupes', () => {
    assert.deepEqual(parsePathList(['src\\a.js', './src/a.js', 'src/a.js', './lib/x.js']), ['src/a.js', 'lib/x.js']);
  });

  it('caps the list at 50 paths', () => {
    const many = Array.from({ length: 80 }, (_, i) => `src/file${i}.js`);
    assert.equal(parsePathList(many).length, 50);
    assert.equal(parsePathList(many.join('\n')).length, 50);
  });

  it('returns an empty list for empty or missing input', () => {
    assert.deepEqual(parsePathList(''), []);
    assert.deepEqual(parsePathList(undefined), []);
  });
});

describe('parseGuards', () => {
  it('splits strings and arrays the same way and dedupes', () => {
    assert.deepEqual(parseGuards('src/payments/retry/*; retry*\nsrc/payments/retry/*, retrypolicy'), [
      'src/payments/retry/*',
      'retry*',
      'retrypolicy',
    ]);
    assert.deepEqual(parseGuards(['a/*', ' b* ', 'a/*']), ['a/*', 'b*']);
  });

  it('caps at 10 patterns', () => {
    const many = Array.from({ length: 15 }, (_, i) => `dir${i}/*`);
    assert.equal(parseGuards(many).length, 10);
  });

  it('never returns a pattern longer than 120 characters', () => {
    const out = parseGuards([`src/${'x'.repeat(200)}/*`, 'src/ok/*']);
    assert.ok(out.every((p) => p.length <= 120));
    assert.ok(out.includes('src/ok/*'));
  });

  it('returns an empty list for empty or missing input', () => {
    assert.deepEqual(parseGuards(''), []);
    assert.deepEqual(parseGuards(null), []);
  });
});

describe('matchGuards: path globs', () => {
  const d = decision({ guards: ['src/payments/retry/*'] });

  it('matches repo-relative and absolute paths at a segment boundary', () => {
    const rel = matchGuards(d, { paths: ['src/payments/retry/policy.ts'] });
    assert.equal(rel.length, 1);
    assert.equal(rel[0].pattern, 'src/payments/retry/*');
    assert.equal(rel[0].target, 'src/payments/retry/policy.ts');
    assert.equal(matchGuards(d, { paths: ['/home/x/repo/src/payments/retry/policy.ts'] }).length, 1);
  });

  it('does not match when the pattern starts mid-segment or the path is unrelated', () => {
    assert.deepEqual(matchGuards(d, { paths: ['mysrc/payments/retry/policy.ts'] }), []);
    assert.deepEqual(matchGuards(d, { paths: ['src/search/index.ts'] }), []);
  });

  it('supports ** across any depth', () => {
    const deep = decision({ guards: ['**/retry/**'] });
    assert.equal(matchGuards(deep, { paths: ['src/a/retry/b/c.ts'] }).length, 1);
    assert.deepEqual(matchGuards(deep, { paths: ['src/a/retries/b/c.ts'] }), []);
  });

  it('keeps * within one segment and ? to one character', () => {
    const star = decision({ guards: ['src/*.ts'] });
    assert.equal(matchGuards(star, { paths: ['src/a.ts'] }).length, 1);
    assert.deepEqual(matchGuards(star, { paths: ['src/a/b.ts'] }), []);
    const q = decision({ guards: ['src/v?/api.ts'] });
    assert.equal(matchGuards(q, { paths: ['src/v1/api.ts'] }).length, 1);
    assert.deepEqual(matchGuards(q, { paths: ['src/v10/api.ts'] }), []);
  });

  it('is case-insensitive', () => {
    assert.equal(matchGuards(d, { paths: ['SRC/Payments/RETRY/Policy.ts'] }).length, 1);
  });
});

describe('matchGuards: basename globs and identifiers', () => {
  it('a wildcard without a slash matches the file basename only, case-insensitively', () => {
    const d = decision({ guards: ['retry*'] });
    assert.equal(matchGuards(d, { paths: ['src/x/retry-policy.ts'] }).length, 1);
    assert.equal(matchGuards(d, { paths: ['src/x/RetryPolicy.ts'] }).length, 1);
    // The directory is named retry but the basename is not.
    assert.deepEqual(matchGuards(d, { paths: ['src/retry/policy.ts'] }), []);
  });

  it('a plain identifier matches a path segment or an extensionless basename', () => {
    const d = decision({ guards: ['RetryPolicy'] });
    assert.equal(matchGuards(d, { paths: ['src/lib/RetryPolicy.ts'] }).length, 1);
    assert.equal(matchGuards(d, { paths: ['src/retrypolicy/index.ts'] }).length, 1);
    assert.deepEqual(matchGuards(d, { paths: ['src/lib/RetryPolicyFactory.ts'] }), []);
  });

  it('a plain identifier matches a whole word in the text and reports the description as the target', () => {
    const d = decision({ guards: ['RetryPolicy'] });
    const hits = matchGuards(d, { paths: [], text: 'Refactor the retrypolicy class' });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].pattern, 'RetryPolicy');
    assert.equal(hits[0].target, 'the change description');
    assert.deepEqual(matchGuards(d, { text: 'Rename RetryPolicyFactory' }), []);
  });

  it('reports every guard that matched', () => {
    const d = decision({ guards: ['src/payments/retry/*', 'RetryPolicy', 'unrelated/*'] });
    const hits = matchGuards(d, { paths: ['src/payments/retry/policy.ts'], text: 'tweak RetryPolicy defaults' });
    assert.ok(patterns(hits).includes('src/payments/retry/*'));
    assert.ok(patterns(hits).includes('RetryPolicy'));
    assert.ok(!patterns(hits).includes('unrelated/*'));
  });

  it('returns [] when the decision has no guards or nothing is supplied', () => {
    assert.deepEqual(matchGuards(decision({ guards: [] }), { paths: ['src/payments/retry/policy.ts'], text: 'RetryPolicy' }), []);
    const noGuardField = { ...decision() };
    delete noGuardField.guards;
    assert.deepEqual(matchGuards(noGuardField, { paths: ['src/a.ts'], text: 'x' }), []);
    assert.deepEqual(matchGuards(decision({ guards: ['src/a/*'] }), { paths: [], text: '' }), []);
  });
});

describe('scopesForPaths', () => {
  it('returns scopes whose segments appear contiguously in a path', () => {
    assert.deepEqual(scopesForPaths(['src/payments/checkout/retry.ts'], ['payments/checkout', 'data/storage']), ['payments/checkout']);
  });

  it('counts a file name with its extension stripped as a segment', () => {
    assert.deepEqual(scopesForPaths(['src/payments/checkout.ts'], ['payments/checkout']), ['payments/checkout']);
  });

  it('requires the segments to be adjacent and returns normalized scopes', () => {
    assert.deepEqual(scopesForPaths(['src/payments/legacy/checkout/x.ts'], ['payments/checkout']), []);
    assert.deepEqual(scopesForPaths(['src/search/index.js'], ['Search']), ['search']);
  });

  it('returns [] for no paths or no scopes', () => {
    assert.deepEqual(scopesForPaths([], ['payments']), []);
    assert.deepEqual(scopesForPaths(['src/payments/a.ts'], []), []);
  });
});

describe('matchRejectedAlternatives', () => {
  it('matches when every significant title token is present, and returns the reason', () => {
    const hits = matchRejectedAlternatives(POSTGRES, 'Migrate orders to MongoDB');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].option, 'MongoDB');
    assert.match(hits[0].reason, /reconciliation drift/);
    assert.ok(Array.isArray(hits[0].positions));
    assert.ok(Array.isArray(hits[0].tokens));
    assert.ok(hits[0].positions.length > 0);
  });

  it('matches across inflections via stemming', () => {
    const d = decision({ alternatives: [{ option: 'Retry queues', reason: 'ordering bugs' }] });
    assert.equal(matchRejectedAlternatives(d, 'Add a retrying queue for failed calls').length, 1);
  });

  it('requires ALL tokens, not just some', () => {
    const d = decision({ alternatives: [{ option: 'Circuit breaker', reason: 'too slow' }] });
    assert.deepEqual(matchRejectedAlternatives(d, 'Add a breaker to the client'), []);
    assert.equal(matchRejectedAlternatives(d, 'Add a circuit breaker to the client').length, 1);
  });

  it('never matches an alternative with no significant tokens', () => {
    const d = decision({ alternatives: [{ option: 'Keep 3', reason: 'n/a' }] });
    assert.deepEqual(matchRejectedAlternatives(d, 'Keep 3 of everything'), []);
  });

  it('returns [] when the decision has no alternatives', () => {
    assert.deepEqual(matchRejectedAlternatives(decision(), 'Use MongoDB'), []);
  });
});

describe('evaluateDecision: guards and dead options', () => {
  it('a guard hit forces a high-confidence conflict even when the text is vague', () => {
    const d = decision({ guards: ['src/payments/retry/*'] });
    const v = evaluateDecision(d, 'Clean up dead code', { filePaths: ['/repo/src/payments/retry/policy.ts'] });
    assert.equal(v.conflicts, true);
    assert.equal(v.confidence, 'high');
    assert.equal(v.matchedOn, 'path');
    assert.equal(v.guard.pattern, 'src/payments/retry/*');
    assert.equal(v.deadOption, null);
    assert.ok(v.explanation.startsWith('This change touches '));
  });

  it('the same vague text without matching files is not a conflict', () => {
    const d = decision({ guards: ['src/payments/retry/*'] });
    assert.equal(evaluateDecision(d, 'Clean up dead code').conflicts, false);
    assert.equal(evaluateDecision(d, 'Clean up dead code', { filePaths: ['src/search/index.ts'] }).conflicts, false);
    assert.equal(evaluateDecision(d, 'Clean up dead code', { filePaths: ['src/search/index.ts'] }).guard, null);
  });

  it('plain keyword conflicts report matchedOn keyword with no guard or dead option', () => {
    const v = evaluateDecision(decision(), 'Remove the retry policy from checkout');
    assert.equal(v.conflicts, true);
    assert.equal(v.matchedOn, 'keyword');
    assert.equal(v.guard, null);
    assert.equal(v.deadOption, null);
  });

  it('proposing a rejected option is a dead-option hit with the recorded reason', () => {
    const v = evaluateDecision(POSTGRES, 'Migrate orders to MongoDB');
    assert.equal(v.conflicts, true);
    assert.equal(v.matchedOn, 'rejected-alternative');
    assert.equal(v.deadOption.option, 'MongoDB');
    assert.match(v.deadOption.reason, /reconciliation drift/);
    assert.ok(v.explanation.startsWith('This issue proposes '));
    assert.ok(v.explanation.includes('was considered and rejected in active decision'));
    assert.ok(v.explanation.includes(v.deadOption.reason));
  });

  it('an add stance toward a rejected option is high confidence', () => {
    const v = evaluateDecision(POSTGRES, 'Add a MongoDB cluster for orders');
    assert.equal(v.matchedOn, 'rejected-alternative');
    assert.equal(v.confidence, 'high');
  });

  it('a neutral mention of a rejected option is medium confidence', () => {
    const v = evaluateDecision(POSTGRES, 'Dashboard for MongoDB metrics');
    assert.equal(v.conflicts, true);
    assert.equal(v.matchedOn, 'rejected-alternative');
    assert.equal(v.confidence, 'medium');
    assert.equal(v.deadOption.option, 'MongoDB');
  });

  it('removing a rejected option is NOT a dead-option hit', () => {
    const v = evaluateDecision(POSTGRES, 'Remove MongoDB');
    assert.equal(v.deadOption, null);
    assert.notEqual(v.matchedOn, 'rejected-alternative');
  });

  it('a guard takes precedence over a rejected option', () => {
    const d = { ...POSTGRES, guards: ['src/data/*'] };
    const v = evaluateDecision(d, 'Migrate orders to MongoDB', { filePaths: ['src/data/db.ts'] });
    assert.equal(v.matchedOn, 'path');
    assert.equal(v.guard.pattern, 'src/data/*');
    assert.ok(v.explanation.startsWith('This change touches '));
  });
});

describe('evaluateAll', () => {
  it('passes ctx through so a guard flags a decision in the conflicts list', () => {
    const d = decision({ guards: ['src/payments/retry/*'] });
    const res = evaluateAll([d], 'Clean up dead code', 'payments/checkout', { filePaths: ['src/payments/retry/policy.ts'] });
    assert.equal(res.hasDecisions, true);
    assert.equal(res.conflicts.length, 1);
    assert.equal(res.conflicts[0].verdict.matchedOn, 'path');
  });

  it('uses a files-aware message when empty and file paths were supplied', () => {
    assert.equal(evaluateAll([], 'x', 'search', {}).message, 'No decisions on file for this scope.');
    assert.equal(evaluateAll([], 'x', 'search', { filePaths: [] }).message, 'No decisions on file for this scope.');
    assert.equal(
      evaluateAll([], 'x', 'search', { filePaths: ['src/a.ts'] }).message,
      'No decisions on file for this scope or these files.',
    );
  });
});

describe('verdictAndNextActions', () => {
  const high = { decisionId: 'DEC-1', owner: 'Maria Chen', confidence: 'high' };
  const medium = { decisionId: 'DEC-2', owner: 'Priya Nair', confidence: 'medium' };

  it('any high-confidence conflict blocks and tells the agent to stop and ask the owner', () => {
    const { verdict, nextActions } = verdictAndNextActions([high, medium], [], 'payments/checkout');
    assert.equal(verdict, 'block');
    assert.equal(nextActions[0].action, 'stop-and-ask-owner');
    assert.equal(nextActions[0].decisionId, 'DEC-1');
    assert.equal(nextActions[0].owner, 'Maria Chen');
    assert.ok(nextActions.some((a) => a.tool === 'list-decisions'));
    const supersede = nextActions.find((a) => a.tool === 'supersede-decision');
    assert.ok(supersede);
    assert.match(supersede.requires, /owner/i);
  });

  it('only lower-confidence conflicts mean review', () => {
    const { verdict, nextActions } = verdictAndNextActions([medium], [{ decisionId: 'DEC-3', owner: 'Sam', confidence: 'low' }], 'data/storage');
    assert.equal(verdict, 'review');
    assert.equal(nextActions[0].action, 'tell-the-user');
  });

  it('no conflicts is clear with no next actions', () => {
    const out = verdictAndNextActions([], [{ decisionId: 'DEC-3', owner: 'Sam', confidence: 'low' }], 'analytics');
    assert.equal(out.verdict, 'clear');
    assert.deepEqual(out.nextActions, []);
  });
});

describe('engine: scope inheritance', () => {
  let engine;
  beforeEach(async () => {
    ({ engine } = makeEngine());
    await engine.recordDecision({
      title: 'Keep idempotency keys on payments',
      scope: 'payments',
      owner: MARIA,
      rationale: 'Double charges in 2025',
      keywords: 'idempotency',
    });
    await engine.recordDecision({
      title: 'Keep 3 retries on checkout',
      scope: 'payments/checkout',
      owner: MARIA,
      rationale: 'INC-17',
      keywords: 'checkout, retry, retries',
    });
  });

  it('a parent-scope decision applies to a child scope', async () => {
    const res = await engine.checkConflicts({ scope: 'payments/checkout', text: 'Remove idempotency keys from the API' });
    assert.ok(res.conflicts.some((e) => e.decision.scope === 'payments'));
    assert.ok(res.appliedScopes.includes('payments'));
    assert.ok(res.appliedScopes.includes('payments/checkout'));
  });

  it('a child-scope decision never applies to the parent scope', async () => {
    const res = await engine.checkConflicts({ scope: 'payments', text: 'Remove the retry policy from checkout' });
    const ids = [...res.conflicts, ...res.others].map((e) => e.decision.scope);
    assert.ok(!ids.includes('payments/checkout'));
    assert.ok(!res.appliedScopes.includes('payments/checkout'));
  });

  it('listDecisions for a child scope includes parents, but not the reverse', async () => {
    assert.deepEqual((await engine.listDecisions({ scope: 'payments/checkout' })).map((d) => d.scope).sort(), ['payments', 'payments/checkout']);
    assert.deepEqual((await engine.listDecisions({ scope: 'payments' })).map((d) => d.scope), ['payments']);
  });
});

describe('engine: file-path based checks', () => {
  let engine;
  beforeEach(async () => {
    ({ engine } = makeEngine());
    await engine.recordDecision({
      title: 'Keep 3 retries on checkout',
      scope: 'payments/checkout',
      owner: MARIA,
      rationale: 'INC-17',
      keywords: 'checkout, retry, retries',
      guards: 'src/payments/retry/*\nRetryPolicy',
    });
    await engine.recordDecision({
      title: 'Use Postgres for transactional data',
      scope: 'data/storage',
      owner: MARIA,
      rationale: 'ACID',
    });
  });

  it('stores parsed guards on the record, defaulting to an empty list', async () => {
    const [retry, postgres] = await engine.listAll();
    assert.deepEqual(retry.guards, ['src/payments/retry/*', 'RetryPolicy']);
    assert.deepEqual(postgres.guards, []);
  });

  it('a vague change is caught only because the file paths hit a guard', async () => {
    const text = 'Clean up dead code';
    const without = await engine.checkConflicts({ scope: 'platform/tools', text });
    assert.deepEqual(without.conflicts, []);

    const unrelated = await engine.checkConflicts({ scope: 'platform/tools', text, filePaths: ['src/search/index.ts'] });
    assert.deepEqual(unrelated.conflicts, []);

    const res = await engine.checkConflicts({ scope: 'platform/tools', text, filePaths: ['/home/x/repo/src/payments/retry/policy.ts'] });
    assert.equal(res.conflicts.length, 1);
    assert.equal(res.conflicts[0].decision.id, 'DEC-1');
    assert.equal(res.conflicts[0].verdict.matchedOn, 'path');
    assert.equal(res.conflicts[0].verdict.confidence, 'high');
  });

  it('works with an empty scope when file paths are given', async () => {
    const res = await engine.checkConflicts({ scope: '', text: 'Tidy up', filePaths: ['src/payments/retry/policy.ts'] });
    assert.equal(res.conflicts[0].decision.id, 'DEC-1');
  });

  it('includes decisions whose scope is matched by the file paths', async () => {
    const res = await engine.checkConflicts({ scope: '', text: 'Tidy up', filePaths: ['src/data/storage/client.ts'] });
    assert.equal(res.hasDecisions, true);
    assert.ok(res.appliedScopes.includes('data/storage'));
    assert.ok([...res.conflicts, ...res.others].some((e) => e.decision.id === 'DEC-2'));
  });

  it('keeps the plain message when no file paths are given', async () => {
    const res = await engine.checkConflicts({ scope: 'search', text: 'anything' });
    assert.equal(res.message, 'No decisions on file for this scope.');
    assert.deepEqual(res.appliedScopes, ['search']);
  });
});

describe('engine: rejected alternatives end to end', () => {
  it('proposing a rejected option on the seeded Postgres decision is flagged with its reason', async () => {
    const { engine } = makeEngine();
    await engine.seed(SEED_DECISIONS);
    const res = await engine.checkConflicts({ scope: 'data/storage', text: 'Migrate orders to MongoDB' });
    const hit = res.conflicts.find((e) => e.decision.id === 'DEC-2');
    assert.ok(hit);
    assert.equal(hit.verdict.matchedOn, 'rejected-alternative');
    assert.equal(hit.verdict.deadOption.option, 'MongoDB');
  });
});

describe('engine: supersede carries context forward', () => {
  let engine;
  let old;
  beforeEach(async () => {
    ({ engine } = makeEngine());
    old = await engine.recordDecision({
      title: 'Keep 3 retries on checkout',
      scope: 'payments/checkout',
      owner: MARIA,
      rationale: 'INC-17',
      guards: 'src/payments/retry/*',
    });
  });

  it('the new decision inherits the old guards when none are supplied', async () => {
    const { created } = await engine.supersedeDecision({ decisionId: old.id, newTitle: '5 retries on checkout', reason: 'More headroom', owner: MARIA });
    assert.deepEqual(created.guards, ['src/payments/retry/*']);
    assert.deepEqual((await engine.getDecision(created.id)).guards, ['src/payments/retry/*']);
  });

  it('supplied guards replace the inherited ones', async () => {
    const { created } = await engine.supersedeDecision({
      decisionId: old.id,
      newTitle: '5 retries on checkout',
      reason: 'Moved the code',
      owner: MARIA,
      guards: 'src/checkout/resilience/*',
    });
    assert.deepEqual(created.guards, ['src/checkout/resilience/*']);
  });

  it('carries alternatives, reviewWhen and reviewBy onto the new decision', async () => {
    const { created } = await engine.supersedeDecision({
      decisionId: old.id,
      newTitle: '5 retries on checkout',
      reason: 'More headroom',
      owner: MARIA,
      alternatives: 'Fail fast: dropped orders',
      reviewWhen: 'after the Q3 load test',
      reviewBy: '2026-06-30',
    });
    assert.deepEqual(created.alternatives, [{ option: 'Fail fast', reason: 'dropped orders' }]);
    assert.equal(created.reviewWhen, 'after the Q3 load test');
    assert.equal(created.reviewBy, '2026-06-30');
  });
});
