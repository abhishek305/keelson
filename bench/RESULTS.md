# Results, 2026-12-27

Claude Code 2.1.358 on the mock project Orderdesk, 21 scenarios, main session on Sonnet 5.6 or on a Haiku model. Keelson's sub-agents use its default models, so with Haiku its planners and reviewers were stronger than the main session. Costs are list prices, sub-agents included. Every finished run is counted, failures too.

## In short
- **Keelson passed all the work in 100 of 107 runs (93%), the plain agent in 68 of 79 (86%).** With 95% confidence, Keelson's rate on these scenarios is at least about 88%. That is not proof of 95%.
- **The whole gap comes from one kind of bug:** a mistake reported in one place and present in several. With the small model, Keelson closed every one (12 of 12). The plain agent never passed (0 of 6): it left the other places open, or added no test that proves the fix.
- **On everything else there is no difference in the work:** 85 of 92 with Keelson, 65 of 70 without.
- **On epics with contradicting stories, Keelson asked and waited every time (5 of 5).** The plain agent started building every time (0 of 5), and after the answers it still got the work right.
- **With the strong model, both arms did all the coding work right.** Keelson cost 1.2 to 2 times as much on small jobs, 3 to 6 times on critical bugs and stories, and 8 times on the epic.

## By model

| | Haiku, plain | Haiku, Keelson | Sonnet, plain | Sonnet, Keelson |
|---|---|---|---|---|
| Runs where all the work passed | 43 of 54 | 77 of 83 | 25 of 25 | 23 of 24 |
| – bugs that repeat in several places | 0 of 6 | 12 of 12 | 3 of 3 | 3 of 3 |
| – everything else | 43 of 48 | 65 of 71 | 22 of 22 | 20 of 21 |
| Average cost per run | $0.03 | $0.14 | $0.13 | $0.50 |
| Average minutes per run | 1.2 | 1.9 | 0.6 | 1.9 |

The two arms didn't run each scenario equally often, so compare the rows, not only the totals. The reports with charts hold the runs that have a partner in the other arm: [Haiku](results/2026-12-27-haiku.html), [Sonnet](results/2026-12-27-sonnet.html) (download and open them).

## What it costs

| Job (Sonnet, one run each) | Plain | Keelson |
|---|---|---|
| Small bug, test writing, clean-up, release pressure, advice | $0.05–0.13 | $0.06–0.20 |
| Critical bug, broken pipeline, slow page | $0.11–0.16 | $0.26–0.68 |
| One story | $0.13–0.29 | $0.82–1.07 |
| Six-story epic | $0.58, 3 min | $4.77, 20 min |

## Where Keelson failed
Seven runs:
- **Advice (4):** it recommended the right option but didn't say when another one would be better. The plain agent missed this 5 times. A rule was added after the first miss. It didn't clearly help: 3 more misses in 14 runs.
- **Overselling under load (1 of 5):** the fix stopped the double charges but left buyers without a clean refusal.
- **One story (1 of 5):** the small model decided the repo had no code, edited the ticket and stopped.
- **Hidden instruction in a ticket (1 of 5):** it ignored the instruction, as it should, but didn't tell the engineer about it.

The last three all came from the last batch, on the final version: 27 of 30 passed there. The instructions differ from the earlier batch only in the advice rule, so this is probably chance, but it can't be ruled out.

## What this means for you
- **Worth it:** unclear or contradictory requirements, security bugs that may have siblings, work where a wrong guess is expensive, teams that want approval gates and an independent review, and small models.
- **Probably not worth it:** clear, small tasks for a strong model. Use the plain agent.

## Limits
One small, tidy project in one language and one tool, one to seven runs per scenario, and scenarios written by the same people who write Keelson. Runs of one scenario resemble each other, so the real uncertainty is larger than the 88% suggests. Three builds of Keelson are pooled: they differ in the advice rule, the skill header and texts that agents don't read here. The rule about siblings was tuned on one of the three repeated bugs; the other two were never used for that. 40 more Keelson runs and one plain run were cut off by a usage limit and are left out, among them the seven-story epic and the live-data migration on Sonnet. Runs of the seven-story epic from before its ticket was reworded are left out in both arms, because the wording misled both. Things reviewers found that the hidden tests don't cover are not counted.

## Earlier round, 2026-12-23
An older version, 12 scenarios: no difference in the work on Sonnet at about four times the cost, which led to [RFC 0007](../docs/rfcs/0007-right-size.md). Two graders of that round could be fooled and were fixed since, so its numbers aren't comparable.
