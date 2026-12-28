# Architecture

**One source, many tools.** Everything an agent reads is plain Markdown in `core/`. Adapters add the minimum glue each tool needs, and the installer writes both into a repo.

```
core/AGENTS.md ─────────────► AGENTS.md (managed block)  ◄── read natively by Codex, Cursor, OpenCode, Copilot…
core/keelson/** ────────────► .keelson/**   (kit-owned: overwritten on update unless edited)
core/seed/** ───────────────► .keelson/memory/**, docs/agent/ACTIVE.md, tech-debt.md  (team-owned: created once)
profiles/<name>.md ─────────► .keelson/profile.md (team-owned)
adapters/_agents/*.md ──┬───► .claude/agents/*.md   (model from models.yaml)
                        └───► .opencode/agents/*.md (mode: subagent)
adapters/claude-code/** ────► CLAUDE.md block, .claude/hooks, statusline, merged settings.json
adapters/<tool>/** ─────────► each tool's rule/pointer file
scripts/build.js ───────────► skills/keelson (Agent Skill), plugins/keelson (Claude plugin), dist/chatgpt
```

**Ownership.** `.keelson/manifest.json` stores a hash of every kit file written. On update, a kit file whose hash changed (someone edited it) is left alone and the new version goes to `<file>.keelson-new`. Team-owned files are never touched.

**Model roles.** Playbooks say *planner*, *builder*, *reviewer*. `models.yaml` maps roles to real models per tool, and each sub-agent to a role and effort. Only adapters that can pin models use it; others inherit the session model. Optional `max_turns` per agent becomes Claude Code's `maxTurns`.

**Coordinator and builders.** For big work the main session coordinates on the planner model and builder sub-agents do the reading and building. Every sub-agent follows `roles/_subagent-protocol.md`: pre-flight before edits (coordinator replies GO/REVISE), ask instead of guessing, report in ≤40 lines. See RFC 0001.

**Routing.** `playbooks/route.md` sizes each task (T0–T3) and staffs it: `product-manager` and `architect` on the planner, `test-engineer` and `implementer` on the builder, `validator` and `security-reviewer` on the reviewer. See RFC 0002.

**Harness.** `playbooks/harness.md` treats a repeated failure as a missing piece of environment (context, map, legibility, check, tool, spec), promotes rules that keep breaking into checks with fix-it error messages, and runs small garden sweeps graded in `docs/agent/tech-debt.md`. See RFC 0003.

**Epic mode.** `playbooks/epic.md` starts automatically when an epic link or key is given. It takes an existing epic with stories as the input: it reviews each story for gaps (questions, not guesses), approves a story → AC → scenario → test → slice → files traceability table at G2, checks each slice's diff against its allowed files, and re-reads the epic at session start, on resume and before G2, G3, each wave, each G4 and G6, so new or changed stories pause the affected work until approved. See RFC 0004.

**Short requests.** `playbooks/short-request.md` fills in what a one-line request leaves out (the bar, the check-ins, the agent's own look at the result) and ends finished work with a hand-over (RFC 0008).

**Right-sizing.** The team is sized to the work, not only to its area (RFC 0007): clear work that fits one session is planned, built test-first and handed to one independent reviewer without other sub-agents. Epics, unclear or parallel work get the full team. `bench/` measures whether that holds, with and without Keelson.

**Efficiency loop.** `playbooks/efficiency.md` is the measuring core: every T2/T3 slice attempt gets a run-ledger row (kind, tier, tokens or tool calls, retries, first pass, tests and their time). Tests are scoped to the slice, with the full suite once per wave. A retro after each wave proposes at most one evidence-backed change (≥3 slices of a kind), trials it, and keeps or reverts it by measurement in the team-owned `.keelson/memory/project/efficiency.md`. Tier changes are never automatic. The maths runs in code, not in the model: `core/keelson/scripts/metrics.js` (zero dependencies, installed to `.keelson/scripts/`) parses every ledger and the rules table, applies the ≥3, model-gap-only and keep/revert rules, and prints a short table plus trial verdicts. In Claude Code, `hooks/subagent-usage.sh` totals each sub-agent's tokens from its transcript on `SubagentStop`, adds tool calls and duration from the `Agent` tool result on `PostToolUse`, logs them to `.keelson/metrics/usage.jsonl` and hands the numbers to the agent for its ledger row. See RFC 0005.

**Factory.** `playbooks/factory.md` puts Keelson on top of the team's existing CI/CD. First session: when `context.md` hasn't been built, Keelson learns the project from the repo and drafts the project context, a pipeline map (build to roll back, with missing stages reported) and starter team rules for one approval. In Claude Code, `session-start.sh` detects this and reminds the agent. Each task also gets a line (feature, bugfix, dependency, migration, incident), which says what evidence that kind of work needs, while the tier says how much process it gets. For deployed T2/T3 work the plan carries a release check (signals, limits, window, rollback), and after the human merges, the agent checks read-only that the change is live and healthy: HEALTHY, UNHEALTHY or CAN'T TELL. The task waits in `ACTIVE.md` as `watching`, which `session-start.sh` shows on any branch, and `guard-bash.sh` asks the engineer before common deploy and rollback commands. The verdict goes into the run ledger, and `metrics.js` reports first-pass rate and failed releases per line. See RFC 0006.

**Why Markdown and not a framework.** Every agent can read Markdown, teams can review changes in PRs, and nothing breaks when a tool changes its plugin API. Code exists only where a tool needs it (hooks, installer).
