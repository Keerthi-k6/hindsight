# Hindsight — Forge Tech Brief

> Researched 2026-12-17 against developer.atlassian.com by a research agent.
> Items marked (inferred) were not fully verifiable from docs. Gaps noted inline.

## 1. manifest.yml syntax

### jira:issuePanel (verified)
```yaml
modules:
  jira:issuePanel:
    - key: hindsight-panel
      resource: panel
      resolver: { function: resolver }
      render: native
      title: Hindsight
      icon: https://developer.atlassian.com/platform/forge/images/icons/issue-panel-icon.svg
  function:
    - key: resolver
      handler: index.handler
resources:
  - key: panel
    path: src/frontend/index.jsx
```
`title`, `icon`, `key` required. `resource` + `render: native` required for UI Kit.

### jira:globalPage (verified)
Same pattern: `- key: hindsight-admin`, `resource`, `render: native`, `title`.

### rovo:agent (verified)
Required: `key`, `name` (max 30 chars), `prompt` (inline or resource path, CLI 10.6.0+).
Optional: `description`, `icon`, `conversationStarters`, `actions: [<action keys>]`, `skills` (Preview), `followUpPrompt`.

### action modules — top-level key is `action`, NOT `rovo:action` (verified)
```yaml
modules:
  action:
    - key: check-conflicts
      name: Check conflicts
      function: checkConflicts
      actionVerb: GET   # GET/CREATE/UPDATE etc.
      description: Check an issue against active decisions
      inputs:
        issueKey: { title: Issue key, type: string, required: true, description: Jira issue key }
  function:
    - key: checkConflicts
      handler: actions.checkConflicts
```

### rovo:skill (Preview) — skip for MVP
Takes `key`, `source.dir` (folder with SKILL.md, frontmatter name/description), `dependencies.tools: [action keys]`.

### rovo:mcp (Preview) — one per app max (verified)
```yaml
modules:
  rovo:mcp:
    - key: hindsight-mcp
      name: "Hindsight MCP"      # max 30 chars
      tools: [check-conflicts, list-decisions]  # action keys, max 50
```
- External clients: endpoint `https://mcp.atlassian.com/forge/<appId>` where appId is the UUID after `ari:cloud:ecosystem::app/` in app.id.
- OAuth 2.1; user approves scopes+tools; calls run with user permissions.
- A site/org admin must enable external access (off by default): Atlassian Administration > Apps > Sites > site > Connected apps > toggle tools.
- (inferred) Claude Code: `claude mcp add --transport http hindsight <url>` — test early.
- From 2027-01-05, apps with rovo:skill or rovo:mcp must also define `app.rovo` metadata (schema: check app manifest reference).

### trigger — Jira issue events (verified)
```yaml
modules:
  trigger:
    - key: issue-events
      function: onIssue
      events: [avi:jira:created:issue, avi:jira:updated:issue]
      filter: { ignoreSelf: true }
```
Needs `read:jira-work` scope. Filter requires at least one of appIsLicensed/ignoreSelf/expression.

### scheduledTrigger (verified)
```yaml
scheduledTrigger:
  - key: nightly
    function: sweep
    interval: day   # fiveMinute|hour|day|week
```
Max 5/app; function timeoutSeconds 1–900.

## 2. UI Kit (verified unless noted)
- `npm i @forge/react@latest` (v10+ for modern components). Hooks from `react`, `invoke` from `@forge/bridge`.
- Backend resolver:
```js
import Resolver from '@forge/resolver';
const resolver = new Resolver();
resolver.define('listDecisions', async ({ payload, context }) => { /* ... */ });
export const handler = resolver.getDefinitions();
```
- Frontend: `await invoke('listDecisions', payload)`.
- (inferred) issue key: `context.extension.issue.key` in resolver context.
- Avoid the EAP UI Kit worker runtime (can't deploy to production).

## 3. Storage — use KVS (decision)
- `import { kvs, WhereConditions } from '@forge/kvs'`, scope `storage:app`.
- `kvs.set(k, v)`, `kvs.get(k)` (strongly consistent), `kvs.delete(k)`.
- `kvs.query().where('key', WhereConditions.beginsWith('dec#')).limit(n).cursor(c).getMany()` → `{results, nextCursor}`. Eventually consistent; lexicographic key sort; no indexed attributes.
- Free tier: 0.1 GB reads + 0.1 GB writes/month. Fine for hundreds of records.
- Forge SQL: 404 on runtime docs, API unverified, triggers major version upgrade → **do not use**.
- Key plan: `dec#DEC-<n>` record, `idx#<scope>` → list of decision IDs per scope (lowercased), `counter#dec` → next ID.

## 4. Teamwork Graph — stretch goal only (Preview)
- Writes only via `graph:connector` module + `npm i @forge/teamwork-graph` (>=5.3.1): `graph.setObjects({objects, connectionId})`, `graph.setRelationships`, `graph.deleteRelationship`.
- Scopes: `write:object:jira`, `read:object:jira`, `delete:object:jira`. objectTypes e.g. `atlassian:document` (custom types unconfirmed).
- Jira-only, org admin install, admin config under Connected apps. Associations link to issues via `issueIdOrKeys` (max 500/object).
- Reads: GraphQL API, `read:graph:<object>:<product>` scopes; new apps must use curated/persisted queries (no raw cypherQuery).
- **Decision: KVS is source of truth. TWG connector mirror = stretch goal only.**

## 5. Rovo agent — model + cost (inferred)
- rovo:agent manifest has no model/llm property; Rovo supplies the model. `@forge/llm` only needed if our own code calls an LLM.
- `llm` module: 0 free allowance, paid from first token, major version upgrade → **do not use**. Conflict detection stays deterministic. Cost: $0.
- Unverified: whether users need a Rovo licence to chat with the agent.

## 6. Sharing for judges (verified)
1. `forge deploy -e production` then `forge install -e production`.
2. Developer console (/console/myapps/) > app > Distribution > Edit distribution controls > **Sharing** (NOT "Sharing within organization" — that one blocks Marketplace) > choose Atlassian apps > save > copy install link.
- Installers must be site admins. No privacy policy/EULA needed for link sharing.
- Apps with licensing or a Marketplace submission can't be shared by link → keep link sharing until after judging, or submit Marketplace listing as a separate step (listing review ~1 week, so submit early if chasing that bonus).

## 7. Marketplace (partly verified)
- Enable sharing + publish developer space; end-user terms + DPA if personal data; Privacy and Security tab; justify every scope; remote hosts disclosure; report/erase flows if storing personal data.
- Free app: no licensing module needed. Review decision ~1 week.

## Environment notes (local)
- Forge CLI 16.2.0 installed globally (Node v22.24.0).
- npm default registry is an internal Artifactory mirror; use `--registry=https://registry.npmjs.org` for public packages.
- `forge settings set usage-analytics false` already done.
- `forge login` is interactive (browser) — must be run by the user from their own terminal; sandbox can't open a browser.
