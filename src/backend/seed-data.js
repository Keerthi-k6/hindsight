/**
 * Demo decisions matching the SPEC demo script. Shared by the seed-demo-data
 * action, the admin "Seed demo data" button and scripts/seed.mjs.
 *
 * Owners use placeholder account ids: they are display-only for the demo.
 */
export const SEED_DECISIONS = [
  {
    title: 'Keep 3 retries on checkout',
    scope: 'payments/checkout',
    owner: { accountId: 'seed-maria-chen', displayName: 'Maria Chen' },
    rationale:
      'Payment outage INC-17 (Mar 2026): zero-retry config dropped 12k orders during a 3-minute gateway blip.',
    evidence: [
      { url: 'https://example.atlassian.net/browse/INC-17', label: 'INC-17 payment outage' },
      { url: 'https://example.atlassian.net/wiki/ADR-42', label: 'ADR-42 checkout resilience' },
    ],
    keywords: ['checkout', 'retry', 'retries', 'payment', 'fail-fast', 'circuit breaker'],
    alternatives: [
      { option: 'Fail fast with no retries', reason: 'dropped 12k orders in the 3-minute gateway blip (INC-17)' },
      { option: 'Circuit breaker alone', reason: 'breaker opens after 5s; blips shorter than that still need retries' },
    ],
    reviewWhen: 'after the Q3 load test',
    guards: ['**/retry/**', 'RetryPolicy'],
    reviewBy: '2026-06-30',
    createdAt: '2026-03-14T10:00:00.000Z',
  },
  {
    title: 'Use Postgres for transactional data',
    scope: 'data/storage',
    owner: { accountId: 'seed-priya-nair', displayName: 'Priya Nair' },
    rationale:
      'Orders and payments need ACID guarantees and relational integrity. The 2025 document-store pilot produced reconciliation drift that took two sprints to repair.',
    evidence: [{ url: 'https://example.atlassian.net/wiki/ADR-31', label: 'ADR-31 storage choice' }],
    keywords: ['postgres', 'postgresql', 'transactional', 'database', 'sql', 'mongodb', 'nosql', 'orders'],
    alternatives: [
      { option: 'MongoDB', reason: 'reconciliation drift in the 2025 pilot cost two sprints to repair' },
      { option: 'DynamoDB', reason: 'no relational joins; order reconciliation would move to app code' },
    ],
    reviewWhen: 'when order volume exceeds 5x the Mar 2026 peak',
    guards: ['**/migrations/**'],
    createdAt: '2026-01-20T09:30:00.000Z',
  },
  {
    title: 'No PII to third-party analytics',
    scope: 'analytics',
    owner: { accountId: 'seed-sam-okafor', displayName: 'Sam Okafor' },
    rationale:
      'Privacy review: customer PII (names, emails, addresses) must never leave our infrastructure for third-party analytics tools. Only pseudonymous ids are allowed.',
    evidence: [{ url: 'https://example.atlassian.net/wiki/POLICY-7', label: 'POLICY-7 data handling' }],
    keywords: ['pii', 'email', 'personal data', 'analytics', 'third-party', 'tracking', 'mixpanel', 'segment'],
    createdAt: '2026-02-05T14:15:00.000Z',
  },
];
