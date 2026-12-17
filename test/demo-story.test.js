import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createEngine } from '../src/backend/engine.js';
import { DEMO_DECISIONS, DEMO_NEW_DECISION } from '../src/backend/demo-story.js';
import { createFakeStore } from './helpers.js';

async function seeded() {
  const engine = createEngine(createFakeStore(), { now: () => '2026-12-17T10:00:00.000Z' });
  await engine.seed(DEMO_DECISIONS);
  return engine;
}

describe('demo story', () => {
  it('seeds four decisions', async () => {
    const engine = await seeded();
    assert.equal((await engine.listAll()).length, 4);
  });

  it('blocks an agent that writes into the corp account', async () => {
    const engine = await seeded();
    const res = await engine.checkConflicts({
      scope: 'data/lake',
      text: 'Write curated output tables into the corp-lake gold bucket',
      filePaths: ['jobs/export/corp-lake/gold_writer.py'],
    });
    assert.ok(res.conflicts.some((c) => c.decision.id === 'DEC-2'));
    assert.ok(res.conflicts.every((c) => c.verdict.confidence === 'high' || c.verdict.confidence === 'medium'));
  });

  it('flags a proposal to migrate corp data as a previously rejected option', async () => {
    const engine = await seeded();
    const res = await engine.checkConflicts({ scope: 'data/lake', text: 'Migrate corp data into commercial account' });
    const hit = res.conflicts.find((c) => c.decision.id === 'DEC-1');
    assert.ok(hit, 'DEC-1 should flag the migration');
    assert.equal(hit.verdict.matchedOn, 'rejected-alternative');
  });

  it('lets the team supersede the access layer decision and keeps the history', async () => {
    const engine = await seeded();
    const { created } = await engine.supersedeDecision({ ...DEMO_NEW_DECISION, owner: { accountId: 'a', displayName: 'Dana Reyes' } });
    assert.equal(created.supersedes, 'DEC-3');
    assert.equal(created.scope, 'data/lake/access');
    assert.equal(created.alternatives.length, 2);
    assert.equal((await engine.getDecision('DEC-3')).status, 'superseded');
  });
});
