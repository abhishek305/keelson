# RFC: Coordinator and builders (pre-flight, small reports, lean resume)

- **Status:** draft (implemented in the same PR for review)
- **Author:** @abhishek305 · **Date:** 2026-11-28

## Problem
On huge codebases and multi-repo work:
1. The main session reads a lot of code itself, so its context fills fast and it has to hand off often.
2. Resuming costs too much: a new session spends ~10–12% of its context just reading the previous session's handoff and files before doing anything.
3. Builder sub-agents sometimes start coding on a wrong assumption. The parent only finds out after the code is written, so the whole slice is redone.
4. Sub-agent reports can be long (pasted logs, transcripts), which fills the parent's context.

## Proposal
- **Coordinator mode** (`orchestrate.md` §0): the main session runs on the **planner** model at medium effort and does planning, briefing, answering, validating and merging. Reading and building go to **builder** sub-agents (medium effort). Models stay in `models.yaml` (Claude Code defaults: planner `opus`, builder `sonnet`).
- **Sub-agent protocol** (`roles/_subagent-protocol.md`, referenced by every sub-agent):
  - **Pre-flight before edits:** understanding, plan, evals (exact commands), guardrails, questions with defaults. The coordinator replies **GO** or **REVISE** (`orchestrate.md` §2b) before any file changes.
  - **Never guess:** a missing fact returns `NEEDS_INPUT`; a wrong brief returns `BLOCKED`.
  - **Report small:** first line `STATUS: …`, ≤40 lines, logs in the ledger file by path.
- **Briefs** carry **Evals**, **Guardrails** and **Pre-flight: required/skip**. New templates: Pre-flight, Coordinator answer, Sub-agent report.
- **Validation:** new must-checks M7 (no edits before GO; every named eval run) and M8 (no guessed facts); rubric rows for pre-flight and report size.
- **Lean handoff and resume:** handoff under ~120 lines, RESUME POINT under ~15, a **Load only** field, older history in `handoff-history.md`; resume target: first action within ~3% of context.
- **Hard stop:** optional `max_turns` per agent in `models.yaml`, rendered as Claude Code `maxTurns`, set above the context budget so agents normally relay first.

## Alternatives
- **Do nothing.** Keeps today's behaviour: works, but long sessions and rework stay expensive.
- **Coordinator on the strongest model at high effort.** Better judgment, but the coordinator spends most of its tokens on routine review; medium is the default and `spec-driven.md` §2 already says when to go higher.
- **Pre-flight for every sub-agent.** Simpler rule, but wasteful for narrow read-only tasks; so it's required only for roles that edit files.

## Effect on tools
- Claude Code: sub-agents pinned with model, effort and (new) `maxTurns`; the main session's model and effort are still the engineer's choice (`/model`, effort setting). Pre-flight needs either continuing the same sub-agent or a fresh one with brief + pre-flight + answers; both are described.
- OpenCode / Codex / others: instruction-only, as before (models inherit).
- ChatGPT: the slice chat replies with a pre-flight and waits for GO.

## Honest cost
Multi-agent setups use more tokens in total than one agent (Anthropic reports ~15× a chat for its multi-agent research system, https://www.anthropic.com/engineering/multi-agent-research-system). The gain here is where tokens go: most run on the cheaper builder, the planner's context stays small, and pre-flight catches wrong turns before code is written. Small tasks stay single-agent.

## Evidence plan
Golden tasks 38–42 (coordinator delegates; spec-gap question goes to the engineer; edits before GO rejected; oversized report rejected; lean resume). Measure in run logs: pre-flight questions, rejects, tokens or tool calls per slice, and context used before the first action on resume.

## Migration
No layout change. New kit files install on `keelson update`. `models.yaml` is team-owned, so existing installs keep theirs (no `max_turns` → no cap); teams can copy the new lines in.
