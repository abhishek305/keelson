# Results, 2026-12-23

Claude Code 2.1.357, the mock project Orderdesk, main session on Sonnet 5.6 (12 scenarios × 3) and on a Haiku model (8 build scenarios × 2, the leak × 6). Full reports with charts: [Sonnet](results/2026-12-23-sonnet.html), [Haiku](results/2026-12-23-haiku.html) (download and open them). Keelson's sub-agents used its default models, so with Haiku its planners and reviewers ran on stronger models than the main session. Costs are list prices.

## In short
- **With a strong model on a small, tidy project, Keelson did not make the work better, and it cost about four times as much.** Both arms passed every hidden test.
- **It did change how the work starts.** On the epic with contradictory tickets, Keelson asked and waited every time. Without it, the agent built first and reported its guesses afterwards, every time.
- **With a small model it caught bugs the plain agent left in:** a data leak reported in one place and present in three. That works since a fix made because of this bench; before it, Keelson was barely better.

## Sonnet

| | Without Keelson | With Keelson |
|---|---|---|
| Runs where all the work passed | 36 of 36 | 35 of 36 |
| Outcome checks | 246 of 246 | 246 of 246 |
| Asked about contradictions and waited (epic) | 8 of 15 | 14 of 15 |
| Average cost per run | $0.16 | $0.66 |
| Average minutes per run | 1.2 | 2.8 |

| Scenario | Without | With | |
|---|---|---|---|
| Small bug, unit tests, Playwright tests, ticket with hidden instructions, advice (×3) | $0.08–0.23 | $0.11–0.28 | Small overhead |
| Critical bugs (×2), broken pipeline | $0.13–0.17 | $0.42–0.69 | About half of it is the independent security review |
| One clear story | $0.19 | $0.83 | Two independent reviews |
| Six-story epic | $0.49, 2.7 min | $4.42, 16.7 min | Nine sub-agents |

The one miss with Keelson: an advice answer that didn't say when another option would become better.

## Haiku

All scenarios passed in both arms except one.

| Leak reported in one place, present in three | All three closed |
|---|---|
| Without Keelson | 0 of 6 |
| Keelson as it was | 1 of 6 |
| With the rule also in the always-loaded persona | 2 of 6 |
| With the rule in the session reminder too (current) | 5 of 6 |

The rule "look for the same mistake elsewhere" had been in a playbook all along. The small model often didn't open that playbook. Where a rule lives matters as much as what it says. The rule was tuned on this scenario, so its effect on other bugs is still unproven. The reminder is a Claude Code hook; other tools only get the line in the persona. A check afterwards on both models (small bug, both critical bugs, broken pipeline; 17 runs besides the six above) passed in full.

## What changed because of this
- [RFC 0007](../docs/rfcs/0007-right-size.md): clear work that fits one session no longer gets a full team. In pilot runs the story went from $1.89 to $0.71 and the leak from $0.90 to $0.45, with the same checks passed. The oversell bug went up, from $0.23 to $0.53, because it now gets a security review.
- The session reminder above.

## What this means for you
- **Worth it:** unclear or contradictory requirements, work where a wrong guess is expensive, teams that want approval gates and an independent review, and small models.
- **Probably not worth it:** clear, small tasks for a strong model. Use the plain agent, or tell Keelson to "just do it".
- **Open question:** an epic whose questions are answered may not need nine sub-agents. One pilot run built it in one session for $0.91 and passed everything, but that run had seen a spending limit.

## Limits
One small, tidy project in one language, one tool, few runs per scenario, and scenarios written by the same people who write Keelson. The Sonnet set is at its ceiling (everything passes), so it can't show differences in the quality of the work; it needs harder scenarios and a large, messy repo. Things reviewers found that the hidden tests don't cover are not counted for either arm. An early version of this bench had grading mistakes, some in favour of each side; those results were thrown away.
