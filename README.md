# Hindsight

Know why, before you change it. Hindsight is a Forge app for Jira that records team decisions as structured records, warns when new work conflicts with an active decision, and lets you supersede decisions without losing history. Built for Atlassian Codegeist 2026. See `SPEC.md` for the product and `TECH_BRIEF.md` for verified Forge syntax.

## What is in the box

| Surface | Module | Notes |
|---|---|---|
| Issue panel | `jira:issuePanel` `hindsight-panel` | Decisions for the issue's scope, conflict warnings, record and supersede forms |
| Admin page | `jira:globalPage` `hindsight-admin` | All decisions in a searchable table, "Seed demo data" button |
| Actions | `list-decisions`, `check-conflicts`, `record-decision`, `supersede-decision`, `seed-demo-data` | Same logic as the resolvers, JSON in/out |
| Rovo agent | `rovo:agent` `hindsight-agent` | "Hindsight" decision librarian |
| MCP server | `rovo:mcp` `hindsight-mcp` | Exposes the four non-admin actions to external agents |
| Trigger | `issue-events` | Issue created/updated: logs a conflict check, never mutates the issue |

Conflict detection is deterministic and explainable (no LLM): scope index lookup, then keyword and title-term overlap, then a direction heuristic (remove/change vs keep/use, or add vs "no/never"). Rules live in `src/backend/match.js`.

### Decisions carry more than a rationale

- **Rejected alternatives** — what was considered and why it lost, shown in warnings and agent answers so nobody re-proposes a dead option.
- **Review conditions** — "revisit when" free text (for example "after the Q3 load test") plus an optional review date. A decision past its review date is flagged "review due" in the panel and the admin table, marked `stale: true` for agents, and the check-conflicts guidance tells an agent to confirm the decision still holds.
- **Prefill from the issue** — the panel's record form starts from the issue's summary and description, so recording a decision from a ticket is a review-and-save, not a blank form.
- **Guards** — a decision can name the files or identifiers it protects. They are matched against the file paths an agent passes to `check-conflicts`.
- **Scope inheritance** — a decision on `payments` also applies to `payments/checkout`, and `list-decisions` on a scope also returns decisions recorded on its parent scopes.
- **Rejected options are matched** — a ticket that proposes an option a decision already rejected is flagged, citing why it lost.

`check-conflicts` returns a structured `verdict` (`clear`, `review` or `block`) and `nextActions`, so an agent can decide whether to proceed, confirm with the owner or stop. Callers pass `filePaths`, `scope`, a change description or an issue key; `scope` and the change description are optional when `filePaths` is given.

## Layout

```
manifest.yml
src/frontend/panel.jsx     issue panel (UI Kit)
src/frontend/admin.jsx     global page (UI Kit)
src/backend/match.js       pure matching, scoring, explanations
src/backend/engine.js      decision store + conflict check over an injected store
src/backend/store.js       @forge/kvs adapter
src/backend/service.js     shared operations (resolvers, actions, trigger)
src/backend/index.js       resolver handler
src/backend/actions.js     action handlers (Rovo agent and MCP)
src/backend/triggers.js    issue trigger
src/backend/seed-data.js   demo decisions
test/                      node:test unit tests (fake in-memory store)
scripts/seed.mjs           local rehearsal of the seed path
```

KVS keys: `dec#DEC-<n>` records, `idx#<normalized-scope>` ID lists, `counter#dec` ID sequence.

## Setup

Requires Node 22 and Forge CLI 16+ (`npm i -g @forge/cli`).

```bash
npm install --registry=https://registry.npmjs.org   # needed only behind an internal mirror
```

## Local checks (no Forge login needed)

```bash
npm test          # unit tests (node:test, fake KVS)
npm run lint      # eslint
npm run seed:dry  # rehearse the seed data and demo checks in memory
```

`forge lint` requires `forge login` in CLI 16.2. Manifest validation also runs on `forge deploy`.

## Deploy

Run these from your own terminal (login opens a browser).

```bash
forge login
forge register                      # rewrites app.id in manifest.yml
forge deploy -e development
forge install -e development        # product: Jira, site: your dev site
```

When the manifest scopes or modules change, run `forge install --upgrade -e development`.

For judges, deploy and install to production, then in the developer console go to the app, Distribution, Edit distribution controls, **Sharing** (not "Sharing within organization"), choose the Atlassian apps and copy the install link. See `TECH_BRIEF.md` section 6.

## Seed demo data

Two ways, both idempotent (existing decisions are skipped):

1. In Jira open Apps, then **Hindsight decisions**, then **Seed demo data**.
2. The `seed-demo-data` action module runs the same code (it is not exposed to the agent or MCP, so `forge lint` shows a warning that no Rovo module references it).

Seeded decisions: DEC-1 "Keep 3 retries on checkout" (`payments/checkout`, Maria Chen, INC-17 and ADR-42 evidence), DEC-2 "Use Postgres for transactional data" (`data/storage`), DEC-3 "No PII to third-party analytics" (`analytics`). Evidence links point at `example.atlassian.net`; edit `src/backend/seed-data.js` for real URLs before recording the demo.

## Connect Claude Code (MCP)

1. In `manifest.yml`, `app.id` ends with a UUID after `ari:cloud:ecosystem::app/`.
2. A site or org admin enables external access: Atlassian Administration, Apps, Sites, your site, Connected apps, toggle the Hindsight tools.
3. Add the server (command inferred from the docs, test early):

```bash
claude mcp add --transport http hindsight https://mcp.atlassian.com/forge/<APP_UUID>
```

4. Authenticate through the OAuth prompt, then ask Claude Code "remove the retry policy from checkout". It should call `check-conflicts` with scope `payments/checkout`.

## Demo script quick reference

1. Problem framing (30s): decisions get buried, history repeats.
2. Record (60s): on an issue with component `payments/checkout`, open the panel, **Record a decision**: "Keep 3 retries on checkout", owner Maria, rationale INC-17, evidence link. (Or show it already seeded.)
3. The moment (90s): in Claude Code, "remove the retry policy from checkout". Expect a high-confidence conflict citing DEC-1, Maria, March, INC-17.
4. Negative control (60s): same change, scope `search`. Expect "No decisions on file for this scope." (In the panel, type `search` in the Scope field and press **Check scope**.)
5. Supersede (60s): **Supersede** on DEC-1 with "0 retries on checkout, rely on circuit breaker", reason "Retry storm postmortem". DEC-1 becomes superseded, DEC-4 is active, history is intact (see the admin page).
6. Ask why: in Rovo chat, "Why do we retry 3 times on checkout?"

## Design notes and deviations

- **Owner name**: the app requests three scopes, `read:jira-work`, `read:jira-user` and `storage:app`, and no write scope. The forms take an owner name field. If it is blank the app tries `/rest/api/3/myself` and falls back to the account id.
- **Scope fallback**: scope is the first component, then a `scope:<name>` label. There is no custom field, since that needs per-site configuration.
- **No `type: module`**: Forge's webpack bundler treats typeless packages like the official templates, which keeps default imports from `@forge/resolver`, `@forge/api` and `@forge/react` working.
- **Action inputs are flat**: evidence is `evidenceUrl` plus `evidenceLabel` and keywords are a comma-separated string, because action inputs are primitive types.
- **Agent prompt** is inline in `manifest.yml`; there is no `agent.js` because the agent only calls actions.
- **Supersede record** adds `supersedes` and `supersedeReason` fields to the SPEC shape.

## Stretch (not built)

- Teamwork Graph mirror through a `graph:connector` module.
- Trigger posts a comment or flag on likely conflicts (today it only logs).
- `app.rovo` metadata, required from 2027-01-05 for apps with `rovo:mcp` or `rovo:skill`. The installed CLI 16.2 manifest schema does not know the field yet, so check the manifest reference before the first deploy after that date.
- `rovo:skill` module (Preview).
- Atomic ID allocation with KVS transactions.
- Marketplace listing: justify each scope, privacy and security tab, DPA.
