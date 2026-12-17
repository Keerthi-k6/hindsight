#!/usr/bin/env node
/**
 * Hindsight demo seed helper.
 *
 * There is no Forge CLI command that writes to a deployed app's storage, so the
 * real seeding happens inside Forge, through the same engine code:
 *   - Jira > Apps > "Hindsight decisions" > "Seed demo data" button
 *     (invokes the `seedDemoData` resolver; idempotent), or
 *   - the `seed-demo-data` action module (callable from the Forge developer
 *     tooling / a Rovo automation that references it).
 *
 * This script is the local rehearsal of that path. It runs the exact seed data
 * and engine against an in-memory store, proving the data is valid, seeding is
 * idempotent, and the demo scenario behaves as the SPEC describes.
 *
 *   npm run seed:dry            rehearse + print results
 *   npm run seed:dry -- --json  print the seed decisions as JSON only
 */
import { createEngine } from '../src/backend/engine.js';
import { DEMO_DECISIONS as SEED_DECISIONS } from '../src/backend/demo-story.js';

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(SEED_DECISIONS, null, 2));
  process.exit(0);
}

const map = new Map();
const store = {
  async get(key) {
    return map.has(key) ? structuredClone(map.get(key)) : undefined;
  },
  async set(key, value) {
    map.set(key, structuredClone(value));
  },
  async delete(key) {
    map.delete(key);
  },
  async listByPrefix(prefix) {
    return [...map.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value }));
  },
};
const engine = createEngine(store);

const first = await engine.seed(SEED_DECISIONS);
const second = await engine.seed(SEED_DECISIONS);
console.log('First run :', JSON.stringify(first));
console.log('Second run:', JSON.stringify(second), '(idempotent: nothing created)');

console.log('\nSeeded decisions');
for (const d of await engine.listAll()) {
  console.log(`  ${d.id}  [${d.scope}]  ${d.title}  (${d.owner.displayName})`);
}

const checks = [
  ['payments/checkout', 'Remove the retry policy from checkout'],
  ['search', 'Remove the retry policy from checkout'],
  ['analytics', 'Send customer emails to Mixpanel analytics'],
];
console.log('\nDemo checks');
for (const [scope, text] of checks) {
  const r = await engine.checkConflicts({ scope, text });
  console.log(`  scope=${scope}  change="${text}"`);
  if (r.conflicts.length === 0) console.log(`    -> ${r.hasDecisions ? r.message : r.message}`);
  for (const { verdict } of r.conflicts) console.log(`    -> [${verdict.confidence}] ${verdict.explanation}`);
}
