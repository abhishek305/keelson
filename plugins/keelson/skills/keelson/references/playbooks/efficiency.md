# Efficiency loop (measure every run, tune from evidence, learn from your own results)

The goal is **the cheapest correct path**. Each step runs on the lowest model tier that does it right first time, each slice runs the smallest set of tests that proves it, and nothing gets redone. You can't change your weights, so you improve the way `learn-from-corrections.md` does: by writing measured lessons into files that load next session. The difference is that these lessons come from your own run data, not only from corrections.

**Never trade correctness for speed.** Tests, review, the Ready check, approvals and the non-negotiables (`AGENTS.md` section 2) are never cut to save tokens or time. A proposal that would weaken one of them is refused.

## 1. Run ledger (every T2/T3 slice and every sub-agent task)
Append one row per attempt to `docs/agent/<task>/run-log.md`, using the "Run ledger" row in `templates.md`.
- **Kind** is the slice's type tag from the plan: `contract` (schema, API signature, migration), `logic`, `ui`, `integration`, `data` (backfill, query, pipeline), `test-only`, `docs`, `config`. It's what lets you compare like with like.
- Take numbers from what the tool reports (usage, tool-call counts, timestamps; in Claude Code a `USAGE (Keelson)` note after each sub-agent gives them). If the tool doesn't report something, write `n/r`. Never estimate a number you didn't measure.
- Keep the formats the script reads (no `|` inside cells unless escaped as `\|`): `YYYY-MM-DD` dates, tokens and calls as `41k / 22`, times with units (`6m`, `45s`), and test time after a `·` in the tests cell. Tag trial slices in the tier cell: `builder · high (efficiency E-004)`.
- **First pass?** is yes only if the slice passed validation and its checks with no retry and no REVISE. Answers to NEEDS_INPUT questions don't count against it: asking is cheaper than guessing. A failure found later (wave-end full suite, G6, CI, review, production) that traces to this slice turns its First pass? to `no`, adds an attempt row, and records the gap.
- **Gap** (on a failed attempt): the missing piece named per `harness.md` §1 (context, map, legibility, check, tool, spec), or `model` when the spec and context were complete.
- **Line** is the line of work (`factory.md` §5; two are written `bugfix + migration`). **Release** is the verdict of the release check, added to the task's rows once it's known: `healthy`, `unhealthy`, `unknown`, or `—` when it isn't deployed or isn't checked yet; when one task has several releases, add an ID: `healthy (r2)`. An older run log without these columns still works; don't rewrite it.
- T1 work gets one line at most, and only when something went wrong (a retry, a wrong assumption).

## 2. Test only what proves the change, then everything once
- **Per slice:** run the tests mapped to the slice's ACs (its rows in the traceability table, or its `Tests:` line), plus the existing tests for the files it changes. Find those through the repo's conventions (co-located `*.test.*`, imports, the test runner's related-files option) and name the tests you ran. Report it as `scoped: <n> tests pass; full suite pending (wave end)`, never as "all tests pass".
- **Per wave and at G6:** the full suite for the touched packages and the packages that depend on them, plus the combined checks (`spec-driven.md` §4). Before the PR, everything CI would run (`build-and-ship.md` G6). A failure here goes back to the slice that caused it.
- Record the test time in the ledger. If tests take more than half a slice's time, or a check is flaky, that's a harness gap: propose the fix (`harness.md`). Never rerun a check until it's green, or skip one (non-negotiable 5).

## 3. Pick the tier from evidence, not habit
- At planning (G2), give every slice a **kind** and a **tier · effort**. Start from `models.yaml`, then apply any `kept` row for that kind in `.keelson/memory/project/efficiency.md`, and say so in the slice header: `tier builder · medium (efficiency E-003)`.
- **When a slice fails:** name the gap first. A missing fact or a vague step means fixing the spec, not using a bigger model (`spec-driven.md` §4).
- **If the spec was complete and the slice still failed its 2 retries:** escalate (`orchestrate.md` §4) and offer, as one option, re-running it on the planner tier. If your tool can't run the implementer on another tier, the options are that the coordinator builds it or the engineer decides. Log the choice. Only the retro (§4) turns this into a standing tier change.
- Never change a tier silently. A standing move down a tier needs a kept trial; during an approved trial only the trial slices move.

## 4. Efficiency retro (after each wave of a T3 or epic, and after each T2 merge; once per merge)
**Run `node references/scripts/metrics.js` first**, from the repo root (add `--exclude <task>/<slice>,...` for slices to leave out; in a skill-only install, run the copy in the skill's folder with `--root <repo>`). It reads every ledger and `efficiency.md`, and prints the stats below, the ≥3 check, trial verdicts and candidate changes, all computed exactly. Use its numbers; don't redo the arithmetic or read every row into context. No Node? Read the ledger rows for each kind across `docs/agent/*/run-log.md`, dated after the kind's `Since` date in `efficiency.md`, and apply the same rules by hand. If no kind has ≥3 new slices, say `No retro: <n> new rows` in one line and stop.

Otherwise report in ≤8 lines, by kind and tier:
- first-pass rate, attempts per slice, BLOCKED rate
- median tokens or tool calls per slice, and test time as a share of slice time
- how any `trial` row is doing
- the per-line table, if any line has a failed release or a first-pass rate clearly below the others. `health unknown` is reported as unknown, never counted as healthy. It's context for the engineer; tier changes still follow the ≥3 rule by kind.

**Count fairly.**
- A failure is tier evidence only if its gap is `model`. Spec and context gaps go to the spec template instead.
- Compare slices of the same kind and similar size (files, lines).
- Leave out slices whose spec or ACs changed mid-run (write `excluded: <reason>` in the slice's verdict cell, or pass `--exclude`), and list each excluded slice by ID with the reason, in the retro and in the `efficiency.md` row.

Then **propose at most one change**, with its numbers and sample size, or say `No change: not enough data`. The script's candidates are a starting point, not a decision: check the failure reasons behind them, and prefer a spec fix over a tier change. A pattern needs **≥3 slices of the same kind**.
- **Allowed:** a tier or effort for a kind (up or down), the slice size for a kind, a missing field in the spec template, a narrower test scope that still runs every AC test and every test of the changed files (§2; the full suite per wave and at G6 never changes), or a harness fix. Repeated rejections of a role's output stay with `orchestrate.md` §7.
- **Never proposed:** dropping or weakening tests, running fewer than the slice minimum in §2, skipping review, lowering the Ready check, raising retry limits, or anything in `AGENTS.md` section 2.
- **Example:** `contract slices on builder · medium: 1 of 4 first pass, 3 model-gap failures. Proposal E-004: build contract slices at builder · high. Trial on the next 3 contract slices.`

## 5. Learn: trial, then keep or revert, by measurement
1. On approval, add one row to `.keelson/memory/project/efficiency.md` in the formats at the top of that file (the script reads them), with status `trial`, the baseline numbers, the one measure it must improve (attempts, tool calls, tokens or time, recorded in both baseline and trial), and the run logs and last ledger date it counted. If it changes a team-wide tier, also propose the `models.yaml` line. Both files are team-owned: write only with approval, and commit via PR.
2. Apply it to the next 3 slices of that kind, and measure them the same way as the baseline. An excluded trial slice doesn't count toward the 3, and is reported.
3. **Kept:** the script prints the verdict with its reasons; check them against the rows, then propose it. Propose `kept` only if all 3 trial slices pass validation and CI, the first-pass rate is no lower than the baseline, and the measure named in the trial row is lower (`n/r` can't be compared). Moving a kind down a tier needs 3 of 3 first pass.
4. **Reverted:** propose this otherwise, with the numbers. Fewer than 3 trial slices so far: it stays `trial`. A reverted row stays in the file, so the same idea isn't tried again blindly.
5. Rows nobody has used for ~90 days, or that a newer row contradicts, are proposed for deletion, one line at a time.

## 6. Report
At the end of each wave and epic, give the engineer three lines: what it cost (tokens or tool calls, time), first-pass rate, and the one proposed change (or none). Keep the full ledger in the run log, not in chat.
