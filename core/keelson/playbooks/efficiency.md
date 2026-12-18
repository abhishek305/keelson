# Efficiency loop (measure every run, tune from evidence, learn from your own results)

The goal is **the cheapest correct path**. Each step runs on the lowest model tier that does it right first time, each slice runs the smallest set of tests that proves it, and nothing gets redone. You can't change your weights, so you improve the way `learn-from-corrections.md` does: by writing measured lessons into files that load next session. The difference is that these lessons come from your own run data, not only from corrections.

**Never trade correctness for speed.** Tests, review, the Ready check, approvals and the non-negotiables (`AGENTS.md` section 2) are never cut to save tokens or time. A proposal that would weaken one of them is refused.

## 1. Run ledger (every T2/T3 slice and every sub-agent task)
Append one row per attempt to `docs/agent/<task>/run-log.md` (template "Run ledger" in `templates.md`):
```
| Slice/task | Kind | Role | Tier · effort | Tokens / tool calls | Time | Attempt | First pass? | Stop (BLOCKED / NEEDS_INPUT / PARTIAL / —) | Tests run (scope) · time | Result |
```
- **Kind** is the slice's type tag from the plan: `contract` (schema, API signature, migration), `logic`, `ui`, `integration`, `data` (backfill, query, pipeline), `test-only`, `docs`, `config`. It's what lets you compare like with like.
- Take numbers from what the tool reports (usage, tool-call counts, timestamps). If the tool doesn't report something, write `n/r`. Never estimate a number you didn't measure.
- **First pass?** is yes only if the slice passed validation and its checks with no retry and no REVISE.
- T1 work gets one line at most, and only when something went wrong (a retry, a wrong assumption).

## 2. Test only what proves the change, then everything once
- **Per slice:** run the tests mapped to the slice's ACs (its rows in the traceability table, or its `Tests:` line), plus the existing tests for the files it changes. Find those through the repo's conventions (co-located `*.test.*`, imports, the test runner's related-files option) and say which you ran.
- **Per wave and at G6:** the full suite for the touched packages, plus the combined checks (`spec-driven.md` §4). Before the PR, everything CI would run (`build-and-ship.md` G6).
- Record the test time in the ledger. If tests take more than half a slice's time, or a check is flaky, that's a harness gap: propose the fix (`harness.md`). Never rerun a check until it's green, or skip one (non-negotiable 5).

## 3. Pick the tier from evidence, not habit
- At planning (G2), give every slice a **Kind** and a **Tier · effort**. Start from `models.yaml`, then apply any `kept` row for that kind in `.keelson/memory/project/efficiency.md`, and say so in the slice header: `tier builder · medium (efficiency E-003)`.
- **When a slice fails:** first name what was missing (`harness.md` §1). A missing fact or vague step means fixing the spec, not using a bigger model. If the spec was complete and the slice still failed twice on the builder, the coordinator re-plans that slice on the planner and logs it. Only the retro (§4) turns that into a standing tier change.
- Never change a tier silently mid-run, and never move a slice down a tier without evidence.

## 4. Efficiency retro (after each wave of a T3 or epic, and after each T2 merge)
Read the ledger rows since the last retro (the rows, not a summary). Report in ≤8 lines:
- first-pass rate by kind and tier, retries, BLOCKED rate, median tokens or tool calls per slice by kind, test time as a share of slice time
- what changed against `efficiency.md`, and whether a `trial` row is helping

Then **propose at most one change**, with its numbers and sample size, or say `No change: not enough data`. A pattern needs **at least 3 slices of the same kind** before it counts.
- Allowed changes: a tier or effort for a kind (up or down), the slice size for a kind, a missing field in the spec template, a narrower test scope or a harness fix, a line in a role or brief template.
- Never proposed: dropping or weakening tests, skipping review, lowering the Ready check, raising retry limits, or anything in `AGENTS.md` section 2.
- Example: `Contract slices on builder · medium: first pass 1 of 4, 2 retries each. Proposal E-004: plan contract slices at high effort and add exact error types to their spec block. Trial on the next 3 contract slices.`

## 5. Learn: trial, then keep or revert, by measurement
1. On approval, add one row to `.keelson/memory/project/efficiency.md` with status `trial`, the baseline numbers and the run-log it came from. If it changes a team-wide tier, also propose the `models.yaml` line (team-owned, so it changes only with approval).
2. Measure the next 3 slices of that kind against the baseline.
3. At the next retro, propose `kept` if the trial is at least as correct and cheaper or faster, or `reverted` if it isn't. Write the result with its numbers. A reverted row stays in the file, so the same idea isn't tried again blindly.
4. Rows nobody has used for ~90 days, or that a newer row contradicts, are proposed for deletion, one line at a time.

## 6. Report
At the end of each wave and epic, give the engineer three lines: what it cost (tokens or tool calls, time), first-pass rate, and the one proposed change (or none). Keep the full ledger in the run log, not in chat.
