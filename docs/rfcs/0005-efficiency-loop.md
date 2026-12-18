# RFC: Efficiency loop (run ledger, slice-scoped tests, evidence-based tiers, measured self-learning)

- **Status:** accepted (implemented on main, 2026-12-18)
- **Author:** @abhishek305 (request), drafted by the maintainer agent · **Date:** 2026-12-18

## Problem
The maintainer's top priority (2026-12-18) is how efficiently code is executed and tested, measured in models used and in how the agent learns from its own behaviour. Keelson has the right defaults (planner plans once, builder builds, reviewer judges in a fresh context, tests first, small slices, pre-flights) but nothing measures them:
- The run log has a "Tokens / tool calls" column, but filling it is optional and nothing reads it.
- Tiers are fixed per role. Nothing moves a kind of slice up a tier when the builder keeps failing it, or down when the planner isn't needed.
- No rule scopes tests to the slice, so test time is neither minimised nor tracked.
- Self-learning (`learn-from-corrections.md`) learns from corrections by people, never from the agent's own retries, BLOCKED rates or cost.

## Proposal
A new core playbook, `core/keelson/playbooks/efficiency.md`, referenced from the persona:
1. **Run ledger:** one row per attempt for every T2/T3 slice and sub-agent task: kind, role, tier and effort, tokens or tool calls (as the tool reports them, otherwise `n/r`), time, attempt, first pass, stop reason, tests run with their scope and time, result.
2. **Test scope:** each slice runs the tests mapped to its ACs plus the existing tests of the files it changes. The full suite runs per wave and at G6. Test time is recorded, and slow or flaky checks become harness fixes, never reruns to green.
3. **Evidence-based tiers:** every slice gets a kind and a tier at G2, starting from `models.yaml` plus any `kept` rule in a new team-owned `.keelson/memory/project/efficiency.md`. A failing slice first gets its missing piece named (spec before model). If a complete spec still fails its 2 retries, the coordinator escalates as usual and offers re-running on the planner tier as one option.
4. **Efficiency retro** after each wave (T3/epic) and each T2 merge, once per merge, reading ledger rows across all tasks since each kind's last rule. It stops in one line if no kind has ≥3 new slices. Otherwise: first-pass rate by kind and tier, retries, BLOCKED rate, cost per slice, test-time share, then at most one proposed change. Only `model`-gap failures count as tier evidence (spec and context gaps go to the spec template), comparing slices of the same kind and size.
5. **Measured self-learning:** an approved change is written as a `trial` row with its baseline. The next 3 slices of that kind are measured. It's `kept` only if all 3 pass, the first-pass rate doesn't drop, and a measured cost (attempts, tokens or tool calls, time) falls; moving down a tier needs 3 of 3 first pass. Otherwise it's `reverted`, with the numbers. Reverted rows stay, so ideas aren't retried blindly.

Pointers: `core/AGENTS.md` §6 (the model-roles paragraph shortened to make room), `route.md` §2, `spec-driven.md` §5, `plan-and-stories.md` (slice header gets kind and tier), `build-and-ship.md` (scoped tests), `orchestrate.md` §7, `learn-from-corrections.md` (retro), `templates.md` (run ledger), `epic.md` §7, the ChatGPT instructions, golden tasks 73–78.

## What this deliberately doesn't do
- **No automatic model switching.** Tier changes are proposals the engineer approves, trialled and then kept or reverted by measurement.
- **No speed-for-correctness trades.** Tests, review, the Ready check, approvals and section 2 are excluded from what the retro may propose.
- **No invented numbers.** Unreported metrics are written `n/r`.
- **Capture and aggregation (added 2026-12-18, same day):** `scripts/metrics.js` does the retro's arithmetic deterministically, and a Claude Code hook measures each sub-agent (see Implementation notes). Other tools still report what they can and write `n/r` for the rest.

## Alternatives
- **Do nothing:** keep the optional column. The defaults stay unmeasured, and model choice stays habit.
- **Automatic tier routing from metrics:** cheaper, but it changes behaviour without a human seeing why, and small samples mislead. Rejected for v1. It may return once runnable evals (v0.3) give reliable baselines.
- **Put it in `learn-from-corrections.md`:** it mixes two loops with different inputs (people's corrections vs run data), and that playbook would grow past a quick read.

## Effect on tools
Instruction-only everywhere. Tools that report usage (token counts, tool calls) give a richer ledger, and others record what they can and mark the rest `n/r`. ChatGPT gets one line: the engineer pastes each slice chat's outcome, and the retro works from those.

## Evidence plan
Golden tasks 73–78: unreported metrics written as `n/r`, not guessed; a ledger with a repeated contract-slice failure leads to one proposal with numbers; a ledger with 2 slices leads to "not enough data"; a retro proposal to skip tests is refused; slice tests scoped, full suite at wave end; a trial that lowers the first-pass rate is reverted. Existing tasks 8, 16, 22 and 62 still apply.

## Migration
`keelson update` adds the playbook (kit-owned) and creates `.keelson/memory/project/efficiency.md` once (team-owned, never overwritten). Existing run logs keep working; new rows use the ledger columns.

## Implementation notes (2026-12-18)
- **`core/keelson/scripts/metrics.js`** (zero dependencies, Node ≥18, installed to `.keelson/scripts/`) parses ledger tables by column name in `docs/agent/*/run-log.md`. It groups attempts into slices, applies the per-kind `Since` window from `efficiency.md`, excludes slices marked `excluded` or passed with `--exclude`, and prints stats by kind and tier, the ≥3 check, model-gap vs spec-gap counts, trial verdicts and labelled candidates. Trial verdicts: kept only if 3 trial slices all pass, the first-pass rate is ≥ baseline and the pre-registered measure's median is below baseline; a `down:` change needs 3/3; slices tagged for another trial id don't count. Tested in `test/metrics.test.js`.
- **Claude Code `hooks/subagent-usage.sh`**: on `SubagentStop`, it totals `input + cache_creation + cache_read` and output tokens over the sub-agent transcript's assistant messages, de-duplicated by message id. The `Agent` tool's `totalTokens` is only the final request's count (per the hooks docs), so it isn't used as a run total. On `PostToolUse` with matcher `Agent|Task` (renamed in 2.1.63), it adds `totalToolUseCount` and `totalDurationMs` from `tool_response`, skips background launches, appends to `.keelson/metrics/usage.jsonl` only when `.keelson/` exists, and returns `additionalContext`. Payloads were checked against Claude Code 2.1.352 and https://code.claude.com/docs/en/hooks; `agentType` in `tool_response` is undocumented, so the hook falls back to `tool_input.subagent_type`.
