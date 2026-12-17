/**
 * Demo story loaded by "Seed demo data" and "Reset demo data".
 *
 * A fictional but realistic scenario: a data platform team runs a central data
 * lake across two cloud accounts. The original reason for the split was never
 * written down, and the team is now deciding whether to consolidate. Every name,
 * bucket and number here is invented for illustration.
 *
 * SEED_DECISIONS (seed-data.js) stays as the stable fixture set for tests.
 */
export const DEMO_DECISIONS = [
  {
    title: 'Keep the data lake in two accounts: corp and commercial',
    scope: 'data/lake',
    owner: { accountId: 'seed-dana-reyes', displayName: 'Dana Reyes' },
    rationale:
      'Decided in 2024. The original reasoning was never written down; what survives is a set of facts. Corp buckets follow a medallion layout (bronze, silver, gold), while commercial buckets use a different layout. Moving petabytes looked slow and risky, so the team chose to keep both accounts and hide the split behind an access layer. Reconstructed from the people who were there; treat the "why" as unverified.',
    evidence: [{ url: 'https://example.atlassian.net/wiki/LAKE-ADR-3', label: 'LAKE-ADR-3 account split (partial notes)' }],
    keywords: ['corp', 'commercial', 'account', 'accounts', 'data lake', 'bucket', 'buckets', 'migrate', 'consolidate'],
    alternatives: [
      { option: 'Migrate corp data into commercial', reason: 'judged too slow and risky at petabyte scale; no tooling for a safe cutover in 2024' },
    ],
    reviewWhen: 'when agent workloads make two accounts a blocker, or a cheaper migration path exists',
    reviewBy: '2026-06-30',
    guards: ['corp-lake', 's3://corp-lake*'],
    createdAt: '2024-11-05T09:00:00.000Z',
  },
  {
    title: 'Compute runs only in commercial; corp is read-only',
    scope: 'data/lake/access',
    owner: { accountId: 'seed-dana-reyes', displayName: 'Dana Reyes' },
    rationale:
      'All compute belongs in the commercial account. Jobs may read from corp buckets but must never write to them. This keeps the corp source of record immutable and keeps access reviews simple.',
    evidence: [{ url: 'https://example.atlassian.net/wiki/LAKE-POLICY-2', label: 'LAKE-POLICY-2 lake access rules' }],
    keywords: ['corp', 'write', 'read-only', 'compute', 'commercial', 'role', 'roles', 'bucket'],
    alternatives: [
      { option: 'Write curated output back into corp', reason: 'breaks the immutable source-of-record guarantee that audits rely on' },
    ],
    guards: ['corp-lake'],
    createdAt: '2024-11-12T15:30:00.000Z',
  },
  {
    title: 'Hide the account split behind a unified access layer',
    scope: 'data/lake/access',
    owner: { accountId: 'seed-jordan-lee', displayName: 'Jordan Lee' },
    rationale:
      'Users should not need to know which account holds a table. A catalog and access layer presents one namespace over both accounts, so we can avoid a petabyte migration for now.',
    evidence: [{ url: 'https://example.atlassian.net/wiki/LAKE-ADR-5', label: 'LAKE-ADR-5 unified access layer' }],
    keywords: ['catalog', 'access layer', 'abstraction', 'namespace', 'corp', 'commercial', 'users'],
    alternatives: [
      { option: 'Migrate corp data into commercial', reason: 'too costly to move petabytes in one go; deferred until a safe path exists' },
    ],
    reviewWhen: 'when users or agents still need to know which account a table lives in',
    reviewBy: '2026-09-30',
    createdAt: '2025-02-18T11:00:00.000Z',
  },
  {
    title: 'No PII to third-party analytics',
    scope: 'analytics',
    owner: { accountId: 'seed-sam-okafor', displayName: 'Sam Okafor' },
    rationale:
      'Privacy review: customer PII (names, emails, addresses) must never leave our infrastructure for third-party analytics tools. Only pseudonymous ids are allowed.',
    evidence: [{ url: 'https://example.atlassian.net/wiki/POLICY-7', label: 'POLICY-7 data handling' }],
    keywords: ['pii', 'email', 'personal data', 'analytics', 'third-party', 'tracking'],
    createdAt: '2025-06-05T14:15:00.000Z',
  },
];

/**
 * What the team decides on camera: supersede the access-layer decision with a
 * proof-of-concept migration. Used by the demo script and the story test.
 */
export const DEMO_NEW_DECISION = {
  decisionId: 'DEC-3',
  newTitle: 'Consolidate into commercial: new buckets with the same layout, repoint compute roles',
  reason:
    'Agent workflows need one account to discover and permission against. A proof of concept showed we can create new commercial buckets with the same medallion layout and only change compute roles, so no re-layout of consumers.',
  rationale:
    'Agentic workloads made the two-account model a blocker: cross-account grants confuse tool-using agents and double the access reviews. The POC copied one domain end to end and only the compute roles changed.',
  alternatives: 'Keep the access layer: users and agents still need to know where a table lives\nRe-layout corp data into the commercial layout: breaks every consumer for no gain',
  reviewWhen: 'after the second domain is migrated',
};
