# Changelog

All notable changes to Keelson. Versioning follows [SemVer](https://semver.org/): a change to the installed file layout or to a template other files depend on is a **major** change.

## Unreleased
- **Summaries are not the engineer's voice** (from two Nov 2026 papers on authorization across context compaction and state transfer): compaction summaries, handoffs, relays and memory are treated as derived content. Approvals count only when a file records them with gate, date and who; the engineer's hard constraints go into a new **Pinned constraints** handoff field verbatim and are re-checked after every compaction or resume; relay handoffs can't widen a sub-agent's brief. The Claude Code `SessionStart` hook now adds this note on every compaction, even with no active task. Golden tasks 55–57.
- **Radar:** new `docs/radar.md`, the weekly log of agentic-AI findings the Wednesday run evaluated (adopt / trial / watch / skip), so ideas aren't re-proposed.
- **Team review rules (`REVIEW.md`):** the `peer-reviewer` and `security-reviewer` roles now follow the repo's `REVIEW.md` files (root plus parent folders of changed files) for severity, skips, nit caps and extra checks, the same file Claude Code's Code Review uses. They read it from the base branch, never from the diff under review, and it can't switch off AC coverage, security findings or the non-negotiables. Golden tasks 58–59.
- **Harness engineering** ([RFC 0003](docs/rfcs/0003-harness-engineering.md), from OpenAI's "Harness engineering" write-up): new **Harness** mode and `playbooks/harness.md`. A repeated failure is diagnosed as a missing piece of environment (context, map, legibility, check, tool, spec) before any retry, with a new "Harness fix" template. Rules that keep breaking are promoted to lints or structural tests whose error messages say how to fix them. Agents get documented commands to boot, drive, observe and verify the app (`context.md` → Agent harness). Plans keep a Progress and Decision log. Garden sweeps grade areas and track debt in a new team-owned `docs/agent/tech-debt.md`, and propose small cleanup PRs. Auto-merge is deliberately not adopted. Golden tasks 49–54.
- **Auto-routing and the team** ([RFC 0002](docs/rfcs/0002-auto-routing-and-team.md)): Keelson sizes every task itself (T0 answer, T1 small, T2 feature, T3 epic or risky; `playbooks/route.md`), says the tier in one line and starts. T2/T3 run spec-driven without asking; planning goes to the planner tier (new `architect` sub-agent when the session isn't on it). New roles `product-manager` (requirements and ACs) and `test-engineer` (failing tests first; implementers can't edit them). New **Ready** check before any T2/T3 build. Replaces the size-check offer (AGENTS.md, SessionStart hook, Cursor, ChatGPT). Golden tasks 29–30 updated, 43–48 added.
- Agents missing from an older team `models.yaml` now use the kit's default row instead of the builder.
- **Visual explain:** explaining how a codebase works (onboarding, multi-repo, a flow across ≥3 components) now defaults to an interactive HTML map plus a 5-line summary instead of a long doc. New playbook `visual-explain.md`, self-contained template `.keelson/visual/explorer.html` (architecture map, request-flow step-through, endpoints, data, glossary and open questions; every item sourced and labelled verified / inferred / unknown), new `visual-mapper` sub-agent (builder model), validation rubric and golden tasks 34–37.
- **Coordinator and builders** ([RFC 0001](docs/rfcs/0001-coordinator-and-builders.md)): coordinator mode for big or multi-repo work (planner model at medium effort plans, answers and validates; builder sub-agents read and build). New `roles/_subagent-protocol.md`: pre-flight (understanding, plan, evals, guardrails, questions) before any edit, answered with GO/REVISE; `NEEDS_INPUT` instead of guessing; reports ≤40 lines. Briefs carry evals, guardrails and pre-flight; new templates; must-checks M7–M8; golden tasks 38–42.
- **Leaner handoffs:** handoff under ~120 lines with a **Load only** field and `handoff-history.md` for old history; resume aims to start the first action within ~3% of context.
- **`max_turns`** per agent in `models.yaml`, pinned as Claude Code `maxTurns` (hard stop above the context budget).

## 0.1.0 (unreleased)

First public release.
- Persona, 13 playbooks, 12 roles, evals and templates as tool-neutral Markdown (`core/`).
- Model roles (planner / builder / reviewer) in `.keelson/models.yaml`; stack profiles `generic`, `node-fullstack`, `python-backend`.
- Spec-driven development with executable-spec slices and execution waves.
- Validated multi-agent orchestration, per-agent context budgets, relays, handoff at ~85% and automatic resume.
- Installer run straight from GitHub: `npx github:abhishek305/keelson init | update | doctor | chatgpt | profiles`; kit files vs team-owned files; `.keelson-new` for edited kit files.
- Adapters: Claude Code (sub-agents, guard/context/resume hooks, status line), OpenCode (sub-agents), Codex (skill), Cursor, Copilot, Gemini CLI, ChatGPT pack.
- Agent Skill (`skills/keelson`) and Claude Code plugin + marketplace.
