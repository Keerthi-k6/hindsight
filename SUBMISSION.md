# Codegeist 2026 submission materials

Draft video script and Devpost copy. Claims follow one rule: only what was
verified working on the live site. The Rovo agent is defined in the manifest but
Rovo chat is not available on the demo site, so it is not part of the pitch.

Category: **Apps for Software Teams**. Bonus: **Best app with Atlassian MCP**.

## Demo data state before recording

Reset demo data on the admin page (Apps → Hindsight decisions → Reset demo data,
two clicks). After reset: DEC-1, DEC-2, DEC-3 active. DEC-1 carries rejected
alternatives and a past review date, so the panel and agent answers show both
new features without extra setup.

## Video script (target 3:30–4:30)

| # | Beat | Time | On screen | Say / show |
|---|---|---|---|---|
| 1 | The problem | 0:00–0:30 | Slide or board with old tickets | "Six months ago your team decided something for a reason. Today that reason lives in a Slack thread nobody can find. Someone proposes the exact change that caused an outage — and nothing warns them." |
| 2 | Record a decision | 0:30–1:15 | Jira issue, Hindsight panel | Open KAN-4 (component `payments/checkout`). Show the record form prefilled from the issue. Point out rejected alternatives and the review date fields while filling them. Save. |
| 3 | The moment of conflict | 1:15–2:00 | Same issue | The panel shows a high-confidence conflict: DEC-1, Maria Chen, INC-17 rationale, evidence links, and the "review due" flag. Read the explanation text out loud. |
| 4 | The agent sees it too | 2:00–3:00 | Terminal, Claude Code | `claude mcp add --transport http hindsight https://mcp.atlassian.com/forge/<uuid>` (one line, can be pre-run). Prompt: "I want to remove the retry policy from checkout." Show the tool call, this time passing the file paths it is about to change, and the block verdict with next actions, citing DEC-1, owner, rationale, rejected alternatives, review status. Note the agent refuses to proceed silently. Then a ticket that proposes a rejected alternative is flagged with the reason it lost. |
| 5 | Negative control | 3:00–3:30 | Terminal | Same prompt with scope `search`: "No decisions on file for this scope." One line on why scoping matters. |
| 6 | Supersede, keep history | 3:30–4:15 | Panel + admin page | Supersede DEC-1: "0 retries on checkout, rely on circuit breaker", reason "Retry storm postmortem". Show DEC-1 greyed as history with supersededBy, DEC-4 active. Admin table shows the Review column and superseded rows. |
| 7 | Close | 4:15–4:30 | Admin page or install link | "Hindsight: know why, before you change it. Install, record your first decision, and your team stops relitigating its own history." |

Recording notes: browser at ~1280px width so the panel is visible; terminal
font large; do the MCP auth before recording; reset demo data between takes.

## Devpost copy

### Short description (140 chars max)

Decision memory for Jira: records why your team decided things, and warns — in
the panel and through MCP — when proposed work conflicts.

### What it does

Teams lose the "why" behind their code. The decision happened in a meeting or a
PR thread; six months later a new ticket proposes the exact thing that caused
the last outage, and nothing stops it.

Hindsight is decision memory for Jira:

- **Record** a decision where the work lives: an issue panel with owner,
  rationale, evidence links, rejected alternatives, and an optional review
  condition ("revisit after the Q3 load test") or review date.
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
  history, so the replacement can be traced to its reason ("retry storm
  postmortem"), and decisions past their review date are flagged for a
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
deterministic and unit-tested (53 tests). Storage keys are encoded so scopes
like `payments/checkout` are valid KVS keys.

### Installation

1. Open the install link (below) and grant access to your Jira site.
2. Open any issue and add the Hindsight panel to the issue layout (or use the
   grid icon to show it).
3. Apps → Hindsight decisions → **Seed demo data** to try it with sample
   decisions.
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
