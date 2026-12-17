# Hindsight — Know why, before you change it

> An institutional decision memory for Jira. Records structured decisions, warns
> when new work conflicts with an active decision, and lets you supersede
> decisions honestly.

## Problem

Teams make decisions that outlive the people who made them: "checkout retries
three times", "we use Postgres, not MongoDB", "PII never goes to third-party
analytics". Those decisions live in a comment, a doc, or a meeting note — then
get buried. Months later, a new ticket, PR, or AI agent proposes something that
quietly contradicts one of them. Nobody remembers why the rule existed. The
outage repeats.

## Product (one sentence)

A Forge app that turns decisions into structured, linked records with owners
and rationale, checks new work against them, and shows you the conflict —
with the original context — before you repeat or reverse a past decision.

## Core concepts

A **Decision** record:
- `id` — DEC-42 style, sequential per install
- `title` — short statement of what was decided, e.g. "Checkout retries 3x before failing"
- `scope` — component/policy area the decision applies to, e.g. `payments/checkout`
- `status` — `active` | `superseded`
- `owner` — Atlassian account of the decision owner
- `rationale` — why it was decided
- `evidence` — links (Jira issue, Confluence ADR, incident, PR) supporting it
- `supersededBy` — set when replaced by a newer decision
- `createdAt`, `supersededAt`

## User flows

1. **Record a decision** — From a Jira issue panel: "Record a decision" action.
   Prefills scope from the issue's component, opens a form (title, rationale,
   owner, evidence links). Saves via Forge storage. Panel now shows the
   decision as active for that scope.

2. **Conflict warning (the core loop)** — On a new or edited issue in the same
   scope, the panel runs a conflict check and shows either:
   - **Active decisions for this scope** with an assessment: likely-conflict
     (with rationale + owner + evidence links) vs. no conflict. Likely-conflict
     decisions render as warnings.
   - **"No decisions on file"** — trust message when nothing applies.

   The check must be deterministic and explainable, not vibes: it compares the
   issue's stated change against the decision's scope + keywords + direction.
   MVP: scope match + keyword/direction rules. Stretch: Rovo agent reasons
   over the record and proposes a verdict with citations, human confirms.

3. **Supersede** — From the panel on any decision: "Supersede" action. Requires
   a reason + creates the new record + marks old one `superseded` with a link.
   History is never deleted.

4. **Ask why (Rovo agent)** — Chat: "Why does checkout retry 3 times?" → agent
   answers from decision records with links. This is the Best Agents bonus.

5. **MCP server** — Expose tools `find_decisions(scope, query)` and
   `check_conflict(change_description, scope)` so external agents (Claude Code,
   Cursor, etc.) can check precedent before proposing a change. This is the
   Atlassian MCP bonus and the demo's money shot: Claude Code, mid-task, stops
   and says "this contradicts DEC-42 — here's why".

## What it is NOT

- Not a chatbot wrapper: the conflict check is structured data + rules, with an
  agent layer only where it adds value.
- Not a wiki: no free-form pages; records are structured and queryable.
- Not a blocker: warnings are advisory; superseding is the honest override.

## Demo script (under 5 min)

1. (30s) Problem framing: decisions get buried; history repeats.
2. (60s) Record a decision live from a Jira issue panel: "Keep 3 retries on
   checkout" — owner Maria, rationale: payment outage INC-17, evidence link.
3. (90s) THE MOMENT: In Claude Code (connected to the app's MCP server), ask
   "remove the retry policy from checkout". Claude stops: "This conflicts with
   DEC-42 (Maria, March): kept because of INC-17. Supersede or talk to the
   owner first."
4. (60s) Negative control — proves it's not a canned script: same change
   proposed for a *different* scope (e.g. search service): no warning.
5. (60s) Supersede live: new decision "0 retries on checkout, rely on circuit
   breaker", reason: retry storm postmortem. Old warning clears; history intact.

## Bonus prize mapping

| Bonus | How |
|---|---|
| Best Agents | `rovo:agent` chat + `rovo:action` record/supersede from chat |
| Best MCP app | Forge MCP server exposing find_decisions / check_conflict |
| Best Teamwork Graph | Write Decision entities to TWG + link to issues/people (spike day 1; fallback: Forge storage mirror) |
| Marketplace | Submit for listing (draft review counts) |

## Judging criteria mapping

- Technological Implementation (20%): structured engine + graph writes + agent;
  not an LLM wrapper; negative control proves real evaluation.
- Design (20%): complete loop — record → warn → supersede → ask-why.
- Potential Impact (20%): repeated-mistake prevention; named audience (eng
  leads, PMs); measurable (conflict warnings saved re-litigation).
- Innovation (20%): "case law for teams"; precedent-checking for AI agents is new.
- Presentation (20%): negative-control demo beats any summarizer.

## Scope fence (5-day build, mostly agents)

**MVP (must have):** issue panel, record + list decisions, deterministic conflict
check, supersede, seeded demo data, install link for judges.

**Bonus layer (time-permitting, in order):** Rovo agent → MCP server → TWG write
→ Marketplace submission.

**Out of scope:** Confluence ingestion, auto-detection of decisions from
comments, notifications, i18n, custom scopes beyond component strings.

## Non-goals / risks

- Teamwork Graph write access may be gated → fallback to Forge storage, keep
  graph-read if available.
- Forge LLM costs are unsubsidized → agent uses Rovo's hosted model, not Forge LLMs.
- Judge install friction → test the install link on a clean site before submitting.
