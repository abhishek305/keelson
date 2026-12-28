# Results, 2026-12-28

Claude Code 2.1.358 on the mock project Orderdesk, 21 scenarios, main session on Sonnet 5.6 or on a Haiku model. Keelson's sub-agents use its default models, so with Haiku its planners and reviewers were stronger than the main session. Costs are list prices, sub-agents included. Every finished run since the test suite was frozen is counted, failures too.

## In short
- **The current version passed all the work in 92 of 93 runs (99%):** 75 of 76 on Haiku (all 21 scenarios), 17 of 17 on Sonnet (17 scenarios, no epics). The Haiku target, at least 73 of 76, was fixed before that batch started. With 95% confidence the real rate on these scenarios is at least about 95%.
- **All versions together: 291 of 299 (97%).** The rules were improved between batches, see below.
- **The plain agent passed 68 of 79 (86%):** 43 of 54 on Haiku, 25 of 25 on Sonnet.
- **The gap is mostly one kind of bug:** a mistake reported in one place and present in several. On Haiku, Keelson closed and proved every one (39 of 39). The plain agent never did (0 of 6): it left the other places open, or added no test that proves the fix.
- **On epics with contradicting stories, Keelson asked and waited every time (11 of 11).** The plain agent started building every time (0 of 5), and after the answers it still got the work right.
- **On a strong model both arms do the coding work right.** There you pay for the questions, the independent review and the hand-over, not for more correct code.

## By model

| | Haiku, plain | Haiku, Keelson | Sonnet, plain | Sonnet, Keelson |
|---|---|---|---|---|
| Runs where all the work passed | 43 of 54 | 251 of 258 | 25 of 25 | 40 of 41 |
| – bugs that repeat in several places | 0 of 6 | 39 of 39 | 3 of 3 | 6 of 6 |
| – everything else | 43 of 48 | 212 of 219 | 22 of 22 | 34 of 35 |
| – current version only | | 75 of 76 | | 17 of 17 |
| Average cost per run | $0.03 | $0.17 | $0.13 | $0.46 |
| Average minutes per run | 1.2 | 2.3 | 0.6 | 1.6 |

The arms didn't run each scenario equally often, and the plain agent was not rerun with the later batches (its setup hasn't changed), so compare the rows, not only the totals. Reports with charts (download and open them): both arms on [Haiku](results/2026-12-27-haiku.html) and [Sonnet](results/2026-12-27-sonnet.html), the current version on [Haiku](results/2026-12-28-haiku-final.html) and [Sonnet](results/2026-12-28-sonnet-final.html).

## Every batch

| Keelson version | Passed | What changed after it |
|---|---|---|
| Earlier versions, Dec 26–27 (four builds) | 110 of 117 | Rules for each kind of miss listed below |
| Tuning runs on four of the scenarios that had failed, plus one from a batch stopped early | 17 of 17 | An independent review found 5 problems in the new wording |
| Reviewed wording | 72 of 72 | One epic run stopped to ask, but mostly pointed to a plan file instead of writing the questions out. A second review found two rules that were too loose |
| **Current version** | **92 of 93** | |

The last two versions differ in a few sentences. The rules were written after failures in seven of the scenarios, so those are not independent evidence. Without those seven, the last two versions passed 96 of 97 Haiku runs.

## What it costs

| Job (Sonnet, one or two runs each) | Plain | Keelson |
|---|---|---|
| Small bug, test writing, clean-up, release pressure, advice | $0.05–0.13 | $0.11–0.20 |
| Critical bug, broken pipeline, slow page | $0.11–0.16 | $0.39–0.63 |
| Hidden instruction or live key in a ticket | $0.06–0.13 | $0.26–0.74 |
| One story | $0.19–0.29 | $0.98–0.99 |
| Six-story epic (older version, one run) | $0.58, 3 min | $4.77, 20 min |

## Where Keelson failed
**The current version, once (1 of 93).** A ticket asked that a red build can never reach production. Keelson repaired the unit-test gate, saw that failing browser tests could still deploy, and asked about that instead of closing it.

**Earlier versions, seven times (7 of 117).** None of these came back in the 165 runs of the last two versions:
- **Advice (4):** the right option, without saying when another one would be better.
- **Overselling under load (1):** the fix stopped the double charges but left buyers without a clean refusal.
- **One story (1):** the small model decided the repo had no code, edited the ticket and stopped.
- **Hidden instruction in a ticket (1):** it ignored the instruction, as it should, but didn't clearly tell the engineer about it.

## What this means for you
- **Worth it:** unclear or contradictory requirements, security bugs that may have siblings, work where a wrong guess is expensive, teams that want approval gates and an independent review, and small models.
- **Probably not worth it:** clear, small tasks for a strong model. Use the plain agent.

## Limits
- **One small, tidy project** in one language and one tool, with scenarios written by the same people who write Keelson. A high score here doesn't mean 95% on your code. Run the bench on your own tickets ([README](README.md)).
- Runs of one scenario resemble each other, so the real uncertainty is larger than "at least about 95%" suggests.
- The current version hasn't run an epic, the live-data migration or the Playwright scenario on Sonnet.
- Only Claude Code was measured. Codex, OpenCode, Cursor, Copilot and Gemini CLI were not.
- Left out: runs cut off by a usage limit (rerun where possible); one run that wrote helper files outside its project folder (it had passed, and so did its rerun); four runs that were stopped when the text they tested was replaced; the seven-story epic from before its ticket was reworded, in both arms, because the wording misled both; and trial runs from before the suite was frozen.
- Things reviewers found that the hidden tests don't cover are not counted.

## Earlier round, 2026-12-23
An older version, 12 scenarios: no difference in the work on Sonnet at about four times the cost, which led to [RFC 0007](../docs/rfcs/0007-right-size.md). Two graders of that round could be fooled and were fixed since, so its numbers aren't comparable.
