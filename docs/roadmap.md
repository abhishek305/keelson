# Roadmap

Direction, not promises. Discuss in GitHub issues; big items need an RFC. New agent-tooling ideas are reviewed weekly in [radar.md](radar.md).

## v0.1 (this release)
Tool-neutral core, model roles, stack profiles, installer (`init/update/doctor/chatgpt`), adapters for Claude Code, Codex, OpenCode, Cursor, Copilot, Gemini CLI, ChatGPT pack, Agent Skill, Claude plugin. Visual code maps; coordinator and builders with pre-flight and lean handoffs (RFC 0001); auto-routing with product-manager, architect and test-first roles and a Ready check (RFC 0002). Factory mode (RFC 0006): set up once, learn the project, a line for each kind of work, and a production health check after merge.

## v0.2: reach and feedback
- Listing: Anthropic plugin directory, skills.sh, awesome lists; a published Custom GPT.
- Codex sub-agents and hooks once their formats settle.
- Docs site with a "first hour with Keelson" walkthrough per tool.
- `keelson feedback`: opens a pre-filled issue with version, tools and (optionally) a redacted lesson.

## v0.3: measurable quality
- **Bench** (shipped in `bench/`): 21 graded scenarios, with and without Keelson, on Claude Code. Next: runners for Codex and OpenCode, more fixture projects (another language, a large repo), and a small scheduled run whose results are published per tool.
- Runnable golden tasks: fixture repos plus headless runs (`claude -p`, `codex exec`, `opencode run`), scored by deterministic checks and a rubric judge; nightly on a small budget, results published per tool.
- More profiles: Go, Java/Spring, Rails, .NET, mobile.

## v0.4+: orchestration
- Forged requests in handed-over work (from arXiv 2612.26127): a hook-level check that flags new money destinations, outbound hosts, environment reads sent out and permission grants in a diff before it's written, as a first layer only (the authors' own checks were evaded; their real controls are confirmation outside the agent and runtime limits such as network denied by default and secrets kept out of the agent's environment); and the same rule in the ChatGPT instructions once there is room.
- A small, tool-neutral runner for the spec's **execution waves**: start builders per slice, collect ledgers, run combined checks, write run logs consistently across tools.
- Shared lesson exchange: opt-in upstreaming of generalised lessons with review.
- Metrics from run logs: blocked rate per slice, retries, relays, tokens per slice. (Shipped with RFC 0005: the run ledger, the efficiency retro, `scripts/metrics.js` aggregating every ledger and evaluating trials, and the Claude Code hook that measures each sub-agent. Next: equivalent capture for Codex and OpenCode once their hook data is documented, and metrics in runnable evals.)
- Harness kit (RFC 0003 follow-ups): a starter structural-test/lint pack with fix-it messages per profile, a "boot per worktree" script template, and a scheduled garden sweep that proposes (never merges) cleanup PRs. Plus a scope-check script that fails when a slice's diff touches files outside its allowed list (Epic mode's G4 check, RFC 0004, made mechanical), and a commitment-step check (hook or CI) that flags a new paid-service SDK or infrastructure resource the approved plan doesn't name (arXiv 2612.02980; today this is a prompt-level rule).
