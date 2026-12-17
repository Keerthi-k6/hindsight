# Codegeist 2026 submission materials

Draft video script and Devpost copy. Claims follow one rule: only what was
verified working on the live site. The Rovo agent is defined in the manifest but
Rovo chat is not available on the demo site, so it is not part of the pitch.

Category: **Apps for Software Teams**. Bonus: **Best app with Atlassian MCP**.

## Demo data state before recording

Reset demo data on the admin page (Apps → Hindsight decisions → Reset demo data,
two clicks). After reset the site holds a fictional data-platform story (all
names, buckets and dates invented):

- **DEC-1** Keep the data lake in two accounts: corp and commercial (2024). The
  "why" was never written down; review is overdue; rejected option "Migrate corp
  data into commercial" (too risky at petabyte scale then).
- **DEC-2** Compute runs only in commercial; corp is read-only. Guarded on
  `corp-lake`.
- **DEC-3** Hide the account split behind a unified access layer (the interim
  plan instead of migrating).
- **DEC-4** No PII to third-party analytics.

Prepare one Jira issue before recording: summary "Migrate corp data into
commercial account", component `data/lake`. The supersede text is in
`DEMO_NEW_DECISION` in `src/backend/demo-story.js`.

## Video script (target 3:30–4:30)

| # | Beat | Time | On screen | Say / show |
|---|---|---|---|---|
| 1 | The problem | 0:00–0:30 | Admin page, DEC-1 | "Two years ago our data team split the lake across two cloud accounts. Today everyone asks why — and nobody knows. The people who decided moved on; the reasoning lived in meetings. So the same debate starts again from zero." |
| 2 | The agent gets stopped | 0:30–1:15 | Terminal, Claude Code | Prompt: "Write the curated output tables into the corp-lake gold bucket." Show the agent call `check-conflicts` with the file path, get a **block** verdict citing DEC-2 (corp is read-only), the owner, and next actions. The agent stops and asks instead of writing. |
| 3 | The old debate resurfaces | 1:15–2:00 | Jira issue, Hindsight panel | Open the prepared issue "Migrate corp data into commercial account". The panel flags it as a **rejected option** in DEC-1 with the 2024 reason ("too slow and risky at petabyte scale") and a **review due** flag. "The context is right here — including that it was meant to be revisited." |
| 4 | Decide, and write it down this time | 2:00–3:00 | Panel | Supersede DEC-3 with "Consolidate into commercial: new buckets with the same layout, repoint compute roles". Reason: agent workflows need one account; a proof of concept showed only the compute roles change. Add the rejected alternatives (keep the access layer; re-layout corp data). Save. DEC-3 stays as history with the link to its replacement. |
| 5 | The agent sees the new reality | 3:00–3:30 | Terminal | Prompt: "Why are we consolidating the lake?" The agent answers from `list-decisions`: the new decision, why, what was rejected, and the history it replaced. |
| 6 | Negative control | 3:30–3:45 | Terminal | A change in an unrelated scope: "No decisions on file for this scope." Warnings only fire when there is something to know. |
| 7 | Close | 3:45–4:15 | Admin page | "Two years from now, nobody has to ask why. Hindsight: know why before you change it." |

Recording notes: browser at ~1280px width so the panel is visible; terminal
font large; do the MCP auth before recording; reset demo data between takes.

## Devpost copy

### Short description (140 chars max)

Decision memory for Jira: records why your team decided things, and warns — in
the panel and through MCP — when proposed work conflicts.

### What it does

Teams lose the "why" behind their architecture. A data team splits its lake
across two cloud accounts; two years later everyone asks why, nobody knows, and
the same debate restarts from zero — while agents happily write into the
account that was meant to be read-only.

Hindsight is decision memory for Jira:

- **Record** a decision where the work lives: an issue panel with owner,
  rationale, evidence links, rejected alternatives, and an optional review
  condition ("revisit when agent workloads make two accounts a blocker") or review date.
- **Warn** at the moment it matters: when an issue is created or updated, the
  panel surfaces any active decision it conflicts with, at a confidence level,
  with a plain-English explanation and the owner to talk to.
- **Answer agents**: the same checks are exposed as an Atlassian MCP server, so
  Claude (or any MCP client) flags a conflicting change before writing code. The
  agent passes the file paths it is about to change and gets back a block
  verdict with next actions. A ticket that proposes an alternative the team
  already rejected is flagged too, with the reason it lost. In our test the
  agent refused to supersede a decision without agreement — the guardrail comes
  from the app, the judgment stays with the team.
- **Supersede, never delete**: replacing a decision keeps the old one as
  history, so the replacement can be traced to its reason ("agent workflows
  need one account"), and decisions past their review date are flagged for a
  revisit.

Conflict detection is deterministic and explainable — scope lookup, keyword and
title overlap, and a direction heuristic (remove/change vs keep, add vs
"no/never"). No LLM in the loop, no data leaves the site, every warning comes
with the matched terms and the confidence behind it.

### How we built it

Forge UI Kit (`@forge/react`) for the panel and admin page, `@forge/resolver`
into a shared service layer, `@forge/kvs` for storage (records, per-scope
indexes, an ID counter), a `rovo:mcp` module exposing four tools, and a trigger
that runs a conflict check on issue events. The matching engine is pure,
deterministic and unit-tested (111 tests). Storage keys are encoded so scopes
like `data/lake/access` are valid KVS keys.

### Installation

1. Open the install link (below) and grant access to your Jira site.
2. Open any issue and add the Hindsight panel to the issue layout (or use the
   grid icon to show it).
3. Apps → Hindsight decisions → **Seed demo data** to load a sample
   data-platform story (fictional).
4. Optional, for the MCP experience: a site admin enables the app's tools under
   Atlassian Administration → Apps → Sites → (site) → Connected apps, then:
   `claude mcp add --transport http hindsight https://mcp.atlassian.com/forge/431d8801-676c-4983-8fa2-0d072811d99c`

### Challenges / what we learned

- Forge KVS rejects `/` in keys, so scope names are hex-encoded into index keys —
  found via production logs, covered by a regression test with a fake store
  that enforces the same rule.
- Action inputs are capped (10 per action), which shaped how evidence and the
  new fields are passed to agents.
- Rovo chat is not available on our demo site, so the agent module ships but
  the MCP path is the verified agent story.

### Bonus claim

**Best app with Atlassian MCP.** The MCP server is the headline, verified end
to end from Claude Code: list, check, record and supersede tools, with
superseded history surfaced so a clean check never hides a replaced guard.

### Accomplishments we're proud of

- The warning is advisory and explainable: every conflict cites the decision,
  owner, month, matched terms and confidence — deterministic, never invented.
- History is never destroyed: supersede writes a replacement and keeps the
  original, with the reason on record.
- The agent guardrail worked in testing: Claude declined to supersede a decision
  without the owner's agreement, exactly as the tool guidance instructs.

### What's next

- Read the linked evidence's live state (issue status, reopened incidents) to
  flag decisions whose support has changed.
- Surface conflicts as an issue comment, not just the panel.

## Open items before submitting

- [ ] Contact email for privacy/support pages (user to choose)
- [ ] Privacy policy and support pages on the install listing
- [ ] Judge-style test: install on a clean second site, follow only the written
      instructions
- [ ] Record and upload the video (public, under 5 minutes)
- [ ] Make the repo public
- [ ] Fill in the Devpost form with this copy
