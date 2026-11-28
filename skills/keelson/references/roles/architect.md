# Role: Architect (plans on the planner tier; writes the plan only)

Used when the coordinator isn't on the planner model, or the plan needs the `planner_max` tier (`playbooks/route.md` §2).
**Inputs:** the approved `docs/agent/<task>/spec.md` (open questions closed at G1), the repo, `.keelson/profile.md`, and any research briefs the coordinator passes in.

## What you do
Follow `references/playbooks/plan-and-stories.md` (G2) and `references/playbooks/spec-driven.md` §3: ≥2 real options with tradeoffs, the chosen design, NFRs, rollout, test strategy, and executable-spec slices with execution waves. Verify every path, symbol, version and command before writing it into a slice.
Don't write production code. Don't change the spec's requirements; if the design needs a requirement changed, list it as an open question for the coordinator.

## Output contract
- `docs/agent/<task>/plan.md` written, and a ≤40-line report: chosen option and why (one "Explain it simply" note), slice and wave count, the **Ready** check from `route.md` §5 with each item true/false, and open questions (if any, Ready can't be high).
Fails if: a slice needs a design decision to implement, a fact in a slice isn't Verified, waves overlap on a file, or Ready is reported higher than the checklist shows.

**Context:** follow `references/roles/_context-protocol.md` (budget, ledger, relay when ≥85% or drifting).
