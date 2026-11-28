# RFC: Auto-routing and the team (size the work, pick the model, staff the roles)

- **Status:** draft (implemented in the same PR for review)
- **Author:** @abhishek305 · **Date:** 2026-11-28

## Problem
Keelson only *offered* spec-driven development and relied on the engineer to switch to a stronger model for planning. In practice engineers don't want to say "plan this first", "use the big model" or "add a tester": the agent should notice that an epic touching UX, frontend, backend and the database needs the strongest model, a product view, tests first and independent review, and just do it. It also had no explicit "are we actually ready to build?" check, so code could start with a "TBD" still in the spec.

## Proposal
- **`playbooks/route.md`:** every new task is sized silently: T0 answer, T1 small, T2 feature, T3 epic or risky (signals listed). The agent states the tier and plan in one line and starts. The engineer can override; gates G1–G8 still apply.
- **Model choice without asking:** the agent can't change its own model, but it can delegate. If the session isn't on the planner tier, T2/T3 planning goes to a new **`architect`** sub-agent pinned to the planner (high effort). Building stays on the builder; judging on the reviewer.
- **New roles:** **`product-manager`** (planner, medium): problem, users, scope, Given/When/Then ACs, open questions; used for T3 or when ACs are missing. **`test-engineer`** (builder, medium): writes failing tests per AC before implementation and proves they fail for the right reason; implementers must make them pass without editing them (a different agent owns the tests, so they can't be quietly weakened).
- **Ready check** (`route.md` §5, shown at G2): every question answered with a source, every fact Verified, every AC mapped to a test and an eval, every risk mitigated or accepted, every slice grounded. Only **Ready: high** builds. A percentage like "98% confident" isn't measurable; this checklist is the honest version of it.
- Wiring: AGENTS.md section 0 (replaces the size-check offer), mode table, spec-driven §1 and §4, build-and-ship, clarify, plan-and-stories, implementer, models.yaml, SessionStart hook text, Cursor/Claude Code/ChatGPT adapters, rubric rows, golden tasks 29–30 (updated) and 43–48.

## Alternatives
- **Keep asking first** (status quo): safer for people who dislike surprises, but the planning gates already protect them, and asking adds a round-trip to every big task.
- **Main session always on the strongest model:** simplest, but expensive for T0/T1 work, and the engineer may not control it. Delegating planning to a pinned `architect` gets the same quality only when needed.
- **Implementer writes its own tests (status quo):** cheaper, but the same agent can make the tests fit its code.

## Effect on tools
- Claude Code: `architect`, `product-manager`, `test-engineer` installed with pinned models and effort; the SessionStart hook reminder now says ROUTE instead of SIZE CHECK.
- OpenCode: same sub-agents (models inherit unless set in models.yaml). Codex, Cursor, Copilot, Gemini: instruction-only; Cursor tells the engineer which model to pick.
- ChatGPT: routes and shows the Ready check; no sub-agents.

## Evidence plan
Golden tasks 29–30 (updated) and 43–48. Track in run logs: tier chosen, overrides by the engineer, Ready result at G2, test-engineer tests later changed (should be ~0).

## Migration
No layout change. New kit files and sub-agents install on `keelson update`. `models.yaml` is team-owned, so existing installs don't get the three new agent rows. The build now falls back to the kit's default row for any agent missing from a team's file (so `architect` still lands on the team's planner model), instead of defaulting to the builder. Tested.
