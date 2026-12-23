@AGENTS.md

## Claude Code specifics (Keelson)
- Sub-agents in `.claude/agents/` are thin wrappers around `.keelson/roles/*.md`, with models pinned from `.keelson/models.yaml` (planner / builder / reviewer). Use them for research, spec-driven builds, independent review and Playwright QA. Routing (`.keelson/playbooks/route.md`) picks them for you: if this session isn't on the planner model, planning for T3, and for T2 that doesn't fit one session, goes to the `architect` sub-agent instead of asking the engineer to switch.
- After each sub-agent finishes, the `subagent-usage.sh` hook adds a `USAGE (Keelson)` note with its measured tokens, tool calls and time (also logged locally in `.keelson/metrics/usage.jsonl`). Copy those numbers into the run-ledger row (`.keelson/playbooks/efficiency.md` §1).
- Guardrail and context hooks live in `.claude/hooks/` and are wired in `.claude/settings.json`. If a hook blocks you, tell the engineer what was blocked and why; never work around it.
