# RFC: Harness engineering (fix the environment, not just the output)

- **Status:** draft (implemented in the same PR for review)
- **Author:** @abhishek305 · **Date:** 2026-11-28
- **Source:** OpenAI, "Harness engineering" — https://openai.com/index/harness-engineering/

## Problem
Keelson handles a failed sub-agent output by rejecting it and retrying (max 2), then escalating. It learns from corrections by writing prose rules. Both treat the symptom. OpenAI's write-up of building a product with agents writing all the code reports the opposite lesson: early slowness came from an underspecified environment, not a weak model, and the fix for a failure was almost never "try harder" but "what capability is missing, and how do we make it legible and enforceable for the agent?". Their other lessons Keelson only partly covers: a short map instead of a giant instruction file, plans as versioned artifacts with progress and decision logs, making the running app (UI, logs, metrics, traces) visible to the agent, enforcing invariants with custom lints whose error messages teach the fix, and continuous "garbage collection" of drift instead of periodic big cleanups.

## Proposal
- **New playbook `playbooks/harness.md`** and a **Harness** mode row in AGENTS.md:
  1. *Diagnose before retrying:* name the gap (context, map, legibility, check, tool, spec) and propose the smallest fix with a new "Harness fix" template.
  2. *Repo is the system of record:* decisions go into versioned files; root instructions are a map, not a manual; prefer boring, in-repo-understandable dependencies.
  3. *Legibility:* one documented command each to boot an isolated copy per branch/worktree, drive the UI, query logs/metrics/traces, and run what CI runs; NFRs become runnable checks. Recorded in `context.md` → Agent harness.
  4. *Invariants, not implementations:* promotion ladder lesson → rule → check; checks' error messages say what, why and how to fix.
  5. *Garden:* sweeps against team rules and context, A–D grades and a debt table in a new seeded `docs/agent/tech-debt.md`, small one-purpose cleanup PRs proposed as a batch.
  6. *Review loop:* self-review plus independent reviewers until no blockers (≤3 rounds) before the human sees it.
- **Wiring:** orchestrate §4 (name the gap before a retry) and §7; learn-from-corrections (new root causes, "missing check" step, retro asks what the harness lacked); plan-and-stories item 12 (Progress + Decision log); project-context and its template (Agent harness table); ChatGPT instructions (one line); golden tasks 49–54.

## What we deliberately don't adopt
- **Auto-merge, optional human review, rerunning flaky tests instead of blocking.** The article itself says this only makes sense when agent throughput far exceeds human attention and would be irresponsible otherwise. Keelson's non-negotiable 3 keeps approvals and merging with humans; flaky tests get a debt row and a fix.
- **Specific stacks** (a particular log store, query languages, browser protocol). Core stays tool-neutral; profiles can name tools.

## Alternatives
- **Only add "diagnose the gap" to orchestrate.md:** smallest change, but leaves legibility, invariants and gardening unwritten, which are where most of the article's leverage is.
- **Make Harness part of Learn mode:** fewer modes, but Learn is triggered by corrections; harness work is also triggered by "make this repo agent-ready" and sweeps.

## Effect on tools
Instruction-only everywhere (no new hooks or sub-agents). New seed file `docs/agent/tech-debt.md` installs once on `init`/`update` and is team-owned. ChatGPT gets one Harness line.

## Evidence plan
Golden tasks 49–54. In run logs, track retries that were preceded by a named gap, and how many repeated rejections fell after a harness fix landed (should drop).

## Migration
No layout change. `keelson update` adds the playbook and the seed file; existing team files are untouched.
