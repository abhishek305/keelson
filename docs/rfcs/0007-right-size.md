# RFC 0007: Right-size the team

- **Status:** accepted (implemented together with this RFC)
- **Author:** @abhishek305 · **Date:** 2026-12-23

## Problem
Routing looked at the *area* of a change, not its size. Anything across layers was T2 with a full team, and anything near tenancy or money was T3. The bench (`bench/`) showed what that costs on small, clear work. One run each on Claude Code with Sonnet as the main session:

| Job | Without Keelson | Keelson before this RFC |
|---|---|---|
| Critical leak, a three-line fix | 11/11 checks, $0.14 | 11/11, $0.90, two sub-agents; in an earlier run it stopped for plan approval with the leak still open |
| One clear full-stack story | 15/15, $0.20 | 15/15, $1.89, five sub-agents |
| Six-story epic with contradictions | 27/29, $0.49: started building before asking | 29/29, $2.94, eight sub-agents |

Costs vary between runs, so read this as a direction, not a price list. In these runs the full team paid off where the tickets were unclear. On the clear jobs, each hand-off made a fresh agent read the same files again and changed no result.

## Proposal
- **Restore fix = T1 in any area.** The code broke an existing rule and the fix only puts it back. The agent must quote the rule, look for the same mistake elsewhere, add a regression test, and get a `security-reviewer` on the diff if it touches auth, tenancy, money or personal data. No quote, no T1.
- **T2 that fits one session** (testable ACs, no open question, about ≤10 files and ≤400 changed lines, nothing to run in parallel) is planned and built by the main session in slices of ≤3–4 files: short plan at G2, failing tests first, `peer-reviewer` (plus `security-reviewer` on its usual triggers) before the diff is shown at G4.
- **T3, Epic mode and bigger T2** keep the full team.

What gets looser, on purpose:
- A restore fix in a security area has no plan approval (G2) any more. It still isn't committed without approval.
- A purely additive migration no longer makes a task T3 by itself.
- In a one-session T2 the slices are shown together at G4. Each is still listed and approved separately.

What gets stricter: a changed *mechanism* for auth, permissions or tenant isolation, and a new kind of tenant-owned data, are now named as T3. One-session work that touches money always gets a `security-reviewer`.

## Alternatives
- **Do nothing.** Teams pay for a full team on clear work and get the same result.
- **Drop the independent review too.** Cheaper, but the review raised points the hidden tests don't cover, such as two merchants sending the gateway the same payment key. It does cost: the oversell bug went from $0.23 to $0.53 in a pilot run.
- **Let one session build epics as well.** One pilot run did, against the written rule, and passed everything at a third of the cost. It had seen a spending cap, and one run isn't enough evidence. Open question for the next bench round.

## Effect on tools
All tools: fewer fresh chats for small features in tools without sub-agents. Planning of one-session work now runs on the session's model instead of the planner tier.

## Evidence plan
Bench before and after, and golden tasks 97–99. Results are in `bench/RESULTS.md`.

## Migration
None. `keelson update` replaces the playbooks.
