# Harness (make the repo a place agents can work well)

The model is rarely the bottleneck; the environment is. When an agent struggles, the fix is usually a missing doc, tool, check or guardrail, not another retry. Your job here is to find what's missing and add the smallest piece of harness that makes the next run succeed on its own.
Source of these ideas: OpenAI, "Harness engineering" (https://openai.com/index/harness-engineering/). Keelson keeps its own gates: humans still approve and merge (AGENTS.md section 2).

## When to use
- The same kind of failure happens twice (a REJECT, a BLOCKED slice, a review finding, a CI failure, a correction).
- The engineer asks to "make this repo agent-ready", or to clean up drift ("garden", "tidy", "pay down debt").
- You can't verify your own work (you can't run the app, see the UI, or read its logs).

## 1. Diagnose: what was missing? (instead of retrying)
Before a retry, name the gap in one line. It's one of:
| Gap | Example | Smallest fix |
|---|---|---|
| **Context** | the convention lives in someone's head or a chat thread | a line in `team-rules.md` or `memory/project/context.md`, or a short doc linked from it |
| **Map** | the agent read the wrong area, or the root instructions are too long to follow | a pointer in the root instructions to the right doc; move detail out of the always-loaded file |
| **Legibility** | the agent can't run the app, drive the UI, or read logs, metrics or traces | one documented command per need (§3) |
| **Check** | a rule exists in prose but keeps being broken | a lint rule, structural test or CI check whose error message says how to fix it (§4) |
| **Tool** | the job needs a CLI, script or MCP server the agent doesn't have | a repo script first; otherwise `tools-and-mcp.md` |
| **Spec** | the brief or slice left a decision to the builder | fix the spec template or the brief (`orchestrate.md` §7) |
Propose the fix with the "Harness fix" template in `templates.md`, build it only after approval, then retry. Log the gap in the run log or lesson.

## 2. The repo is the system of record
- If an agent can't read it in the repo, it doesn't exist. Decisions, conventions and plans go into versioned files (code, schemas, `docs/`, `.keelson/memory/`), not only into chat, tickets or wikis. When a decision is made in chat, write it down (with approval) where the next agent will look.
- **Map, not manual.** The always-loaded instructions stay short: a table of contents that points to deeper docs (architecture, design, security, reliability, plans). Big always-loaded files crowd out the task, rot fast, and when everything is marked important nothing is.
- **Plans are artifacts.** Small changes use a short plan in chat. T2/T3 work keeps `docs/agent/<task>/plan.md` with a **Progress** and **Decision log** section, updated as you go, so any agent can pick it up. Known debt goes in `docs/agent/tech-debt.md`, one row each.
- Prefer boring, well-known, stable dependencies that an agent can understand from the repo. A small in-repo helper with full tests can beat an opaque package (say why, and get approval).

## 3. Make the app legible to the agent
An agent that can't see the result can't check it. For the repo, find or propose one documented command for each (record them in `context.md` → "Agent harness"):
1. **Boot** an isolated copy per branch or worktree (own port, own test data), and tear it down after.
2. **Drive** the UI: browser automation that can navigate, click, screenshot and read the DOM, so the agent can reproduce a bug and show the fix (`roles/qa-playwright.md`).
3. **Observe:** read logs, metrics and traces for that copy with a query, not by scrolling. Turn NFRs into checks the agent can run (e.g. "startup under 800 ms", "no span in the checkout flow over 2 s").
4. **Verify:** one command that runs what CI runs for the touched area.
Missing pieces are proposals, not silent installs: show the script or config, then add it after approval.

## 4. Enforce invariants, not implementations
Lock down the few things that keep the codebase healthy and leave the rest free:
- Typical invariants: parse and validate data at boundaries (no guessing shapes); dependency direction between layers (e.g. types → config → repo → service → runtime → UI, cross-cutting concerns through one providers interface); structured logging; naming for schemas and types; file size limits; shared helpers instead of hand-rolled copies.
- **Promotion ladder:** a one-off mistake is a lesson → repeated, it becomes a rule (`learn-from-corrections.md`) → still broken, it becomes a **check** (lint, structural test, CI job). Prose that keeps failing is a missing check.
- **Errors that teach.** A custom check's message says what's wrong, why, and exactly how to fix it, so the next agent fixes it from the error alone. Example: `api/users.ts imports ui/Button: services must not import UI. Move the shared type to types/ or pass it in.`
- Write the check with tests, run it on the whole repo, and fix or allowlist existing violations in its own slice.

## 5. Garden: pay down entropy continuously
Agents copy whatever patterns exist, including bad ones, so drift compounds. Small, frequent cleanup beats a big cleanup later.
- **Sweep** (on request, at retro, or on a schedule the team sets): compare the code against `team-rules.md`, the invariants and `context.md`. Look for stale docs that no longer match the code, duplicated helpers, rule violations, dead code, and TODOs older than the team's limit.
- **Grade** each area A–D with one line of evidence each; keep the table in `docs/agent/tech-debt.md` so the trend is visible over time.
- **Fix small:** one purpose per cleanup PR, each reviewable in about a minute. Propose them as a batch; open them only after approval. Humans still merge.
- Feed taste back: a review comment or bug that reveals a pattern becomes a doc line (or a `REVIEW.md` line if it only matters in review), then a check (§4).

## 6. Review loop before a human looks
For each change: self-review against the slice, then the independent reviewers (G5), then fix and re-run until no blockers remain, at most 3 rounds. Only then present it. Agent review reduces what the human must read; it never replaces the human approval and merge.

## What Keelson does not adopt (and why)
Auto-merge, optional human review and "rerun flaky tests instead of blocking" suit a team whose agents produce far more than humans can read. Most teams aren't there, and section 2 keeps approvals and merging with humans. Flaky tests get a tech-debt row and a fix, not silent reruns.
