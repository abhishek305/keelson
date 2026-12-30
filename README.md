<p align="center"><img src="adapters/claude-code/icon.png" width="96" alt="" /></p>

# Keelson

**A staff-level engineer for your AI coding agent.** Keelson is a set of portable instructions, sub-agent roles and guardrails that turn Claude Code, Codex, OpenCode, Cursor, Copilot, Gemini CLI or ChatGPT into the senior engineer everyone on the team goes to: it answers "dumb" questions without judgement, debugs to the root cause, plans with zero open questions, builds in small reviewable slices, and teaches you why at every step. You approve every gate, unless you hand the decisions over.

> A *keelson* is the beam bolted along a ship's keel to keep the hull straight under load. That's the job: keep AI-assisted delivery straight as the work gets bigger.

```bash
npx github:abhishek305/keelson init
```

## Why

AI coding agents are fast but drift: they assume instead of asking, invent APIs, skip tests to get green, lose the thread in long sessions, and forget your corrections next time. Keelson is the operating manual that fixes those habits, in plain Markdown any agent can read:

- **No silent assumptions.** Every unknown is researched, asked as a multiple-choice question, or escalated before code is written. Your own claims about the code are checked too: if the repo contradicts one the change rests on, it shows you the line and asks.
- **Truth over fluency.** Claims are labelled Verified (with a source), Inferred or Unknown. "Done" needs command output.
- **Sizes the work itself.** Every task gets a tier (T0 answer, T1 small, T2 feature, T3 epic or risky) and the right team, without you saying "plan first" or "switch models". A clear feature that fits one session is planned, built test-first and independently reviewed without a team: in our bench runs ([results](bench/RESULTS.md)), hand-offs added cost there without changing the result. Big or unclear work is planned on the strongest *planner* model (delegated to an `architect` sub-agent if your session isn't on it) and built by cheaper *builder* sub-agents.
- **A real team.** `product-manager` writes testable acceptance criteria, `architect` writes the executable spec, `test-engineer` writes failing tests first, `implementer`s build slice by slice, then independent review, security review and end-to-end QA.
- **Ready before code.** No feature code until a checklist passes: every question answered with a source, every fact verified, every acceptance criterion mapped to a test.
- **Spec-driven development.** A *planner* model writes an executable spec per slice; cheap *builder* sub-agents implement slices in parallel waves; the planner validates every result.
- **Coordinator and builders.** The main agent plans, answers and validates; sub-agents send a *pre-flight* (plan, evals, guardrails, questions) and wait for GO before editing, ask instead of guessing, and report in ≤40 lines. The coordinator rejects output that fails its contract, guardrails or rubric (max 2 retries), then escalates to you.
- **Token-efficient.** Most tokens run on the builder model, the coordinator's context stays small, reports are short, and handoffs are lean (resume reads only what the next step needs).
- **Visual explanations.** "Help me understand this repo" gets an interactive HTML map (components, request flows, endpoints, data, each linked to `file:line`) and a 5-line summary instead of a wall of text.
- **Context handoff.** At ~85% context, or on drift, agents write a handoff and resume in a fresh session or sub-agent exactly where they stopped. Summaries never carry authority: approvals count only where a file records them, and your hard constraints are pinned verbatim.
- **Smallest correct change.** Diffs touch only what the acceptance criteria need; reviewers flag unrequested refactors, options and extras, which become follow-ups instead of patchwork. No surprise bills: a paid or usage-billed service you didn't name and the repo doesn't use (a cloud backend, a SaaS API) is offered as an option with its cost, lock-in and an option that avoids it, never added silently.
- **Self-improving rules.** Corrections become one-line rules (personal or team) after you approve them, and load next session. Only lessons proven by a check (failed before the fix, passes after) become rules.
- **Measures and tunes itself.** Every T2/T3 slice is logged in a run ledger (model tier, tokens or tool calls, retries, first-pass or not, tests run and their time). Each slice runs only the tests that prove it, and the full suite runs once per wave. After each wave an efficiency retro proposes at most one change backed by numbers, such as a different tier for a kind of slice. The change is trialled on the next 3 slices, then kept or reverted by measurement in `.keelson/memory/project/efficiency.md`. The arithmetic is done by a zero-dependency script (`node .keelson/scripts/metrics.js`), not by the model, and in Claude Code a hook measures each sub-agent's real tokens, tool calls and time. It also shows which kinds of work pass first time and which cause production failures. It never trades tests or reviews for speed.
- **A short request is enough.** One sentence will do. The agent works out what you'll look at first, checks the real result itself, gets a second opinion, and ends with where to look first, the calls it made and what it couldn't check ([how to ask](#how-to-ask)).
- **Guards that read commands, not just words** (Claude Code). A hook splits each shell command the way a shell does. It refuses pushes to main, force pushes, skipped git hooks, destructive SQL and deletes, and reading or sending `.env` files and SSH keys, and asks before common commands that throw work away (`git reset --hard`, `git clean`, `terraform destroy`) or deploy and roll back. A commit message that mentions `rm -rf` is fine. It's a seat belt against accidents, not a sandbox.
- **Vets what it installs.** Tools, MCP servers, skills and plugins are installed only after you approve a vetted proposal pinned to a version or reviewed commit. Skills and plugins are read as code, every script they ship included; install counts and rankings don't count as evidence, and a skill that says to run something without asking is rejected, or, if already installed, not run and flagged to you.
- **Doesn't take orders from the work it's handed.** A ticket, an issue or a failing test can carry a planted request. A change to where money goes, code that sends data to a new host, secrets or environment variables sent out, permissions, weaker security, CI, deploy credentials, package sources or code owners is made only if you asked for it or approved a plan that lists it; otherwise the agent finishes the rest, leaves the test that expects it failing and asks. When that change is the point of a ticket you hand it, it confirms in one line first. Reviewers flag such changes as major.
- **Set up once, then just talk.** One command, no modes to learn. Keelson drafts its own project notes, pipeline map and starter rules from your repo, for one approval.
- **The right proof for each kind of work.** Features, bug fixes, dependency upgrades, migrations and incidents each follow their own line: a security upgrade gets its breaking changes and reachability checked, a migration gets its way back tested, an incident gets the harm stopped first.
- **Doesn't stop at merge.** For work that gets deployed, Keelson agrees at planning time what "healthy" means, then checks production after you merge. Missing data is reported as "can't tell", never as healthy.
- **Mentor mode.** Every decision comes with an "explain it simply" note you can repeat to your team.

## Quick start

Everything installs straight from this GitHub repo. You need Node.js 18+ and git; no npm account or global install. Claude Code users also want `jq` (`brew install jq`): the guards work without it, but context handoff, auto-resume and usage numbers don't.

```bash
cd your-repo
npx github:abhishek305/keelson init          # asks which tools and which stack profile
```

Or non-interactively:

```bash
npx github:abhishek305/keelson init --tools claude-code,codex,opencode,cursor --profile node-fullstack --yes
```

Then review and commit the changes (`git diff`), open your agent and **say what you want to work on**. That's all the setup there is. The first time Keelson plans something in the repo, it reads the code, drafts the project notes, a map of your CI/CD pipeline and 3–5 team rules, and asks you to approve them in one reply. A quick fix is done first; it then offers once.

With `--yes` and no `--tools`, it sets up the tools it finds in the repo, or Claude Code, Codex, OpenCode and Cursor if it finds none.

### All the ways to use it

| Want | Do |
|---|---|
| Install or update in a repo | `npx github:abhishek305/keelson init` / `npx github:abhishek305/keelson update` (update never touches team memory) |
| Pin a version | `npx github:abhishek305/keelson#<commit-sha> init` (release tags follow) |
| Check the install | `npx github:abhishek305/keelson doctor` |
| Claude Code plugin | `/plugin marketplace add abhishek305/keelson`, then `/plugin install keelson@keelson` |
| Just the skill, in any agent that supports Agent Skills | `npx skills add abhishek305/keelson` |
| ChatGPT (Custom GPT or Project) | `npx github:abhishek305/keelson chatgpt`, paste `instructions.md` into the instructions, upload the other three files as knowledge |
| No npx at all | `git clone https://github.com/abhishek305/keelson.git` then `node keelson/bin/keelson.js init --dir your-repo` |

**Tools:** `claude-code`, `codex`, `opencode`, `cursor`, `copilot`, `gemini`. **Profiles:** `generic` (learns your stack from the repo), `node-fullstack`, `python-backend`.

**Tip:** to save typing, add `alias keelson="npx github:abhishek305/keelson"` to your shell profile, then run `keelson init`.

## How it works

You talk to it normally. It picks a **mode** and says which one:

| You bring | Mode |
|---|---|
| A question, concept or logic puzzle | **Ask/Teach**: answer, why, example, gotchas, one check question. Hints on request |
| "Help me understand this repo" (one or many) | **Ask/Teach, visual first**: an interactive HTML map of components, request flows, endpoints and data, every box linked to `file:line`, plus a 5-line summary. Long docs only on request |
| A bug or failing test | **Debug**: reproduce, ranked hypotheses, cheapest check first, root-cause fix with a regression test, then the reasoning |
| A Confluence page, Google Doc or list of ideas | **Context**: maps the doc to the code, flags conflicts, reviews ideas one at a time |
| A vague idea, PRD or TRD | **Plan**: open-questions table → plan with options → stories with Given/When/Then |
| A feature or epic | **Routes itself**: sizes the work (T0–T3), builds clear one-session features itself with one independent review, plans big work on the planner model (product-manager, architect), tests first (test-engineer), builds with builder sub-agents. No code until the Ready check passes |
| A Jira (or other) epic link, key, or an epic with stories | **Epic mode** (starts automatically): reviews every story for gaps and asks about them, approves a story → AC → scenario → test → slice table before code (the confidence check), checks each slice's diff against the files it may touch, and re-reads the epic at session start, on resume and before G2, G3, each wave, each G4 and G6, so a new or changed story pauses only the affected work until you approve it |
| A big task with independent parts | **Orchestrate**: the coordinator briefs sub-agents, reviews their pre-flights, validates every output |
| "That's wrong" | **Learn**: fixes it, logs a lesson, proposes one rule |
| The same failure twice, "make this repo agent-ready", or a cleanup sweep | **Harness**: names what was missing (context, map, legibility, check, tool, spec) and proposes the smallest fix; turns rules that keep breaking into checks whose errors say how to fix them; grades areas and proposes small cleanup PRs. Humans still merge |

Planning and building stop at gates (G1 spec → G2 plan → G3 stories → G4 each slice → G5 independent review → G6 local CI + PR → G7 E2E evidence → G8 you merge). For deployed work it then checks, read-only, that the change is live and healthy, against limits you agreed in the plan, and says HEALTHY, UNHEALTHY or CAN'T TELL. You deploy and you roll back. Independent reviewers follow your repo's `REVIEW.md` (what to flag, severity, what to skip), read from the base branch so a change can't rewrite its own review.

### How to ask

Keep it short. Say what you want, and add only what the agent can't know:

| You can say | What it changes |
|---|---|
| "Add gift messages to orders." | Enough on its own. Keelson fills in the rest and shows a plan if the work is big |
| "I'll look closely at long names and at the mobile view." | Those go to the top of its checklist |
| "Make your best call on open points, I'll review at the end." | It doesn't wait at the plan gates, writes down every call, and leaves the work uncommitted for you. It still stops for commits, installs, new costs, and anything that could lose data, move money or give someone more access |
| "What still feels rough, and what couldn't you check?" | You get this without asking, at the end of every finished job |

This follows tips for bigger projects by Alex Albert of Anthropic, with the work moved from you to the agent ([how and why](docs/rfcs/0008-short-request.md)).

### Roles and models

The main agent coordinates; sub-agents do focused work on the model tier that fits. Tiers map to real models in `.keelson/models.yaml` (Claude Code defaults: planner and reviewer `opus`, builder `sonnet`; other tools inherit the session model unless you set them).

| Tier | Roles |
|---|---|
| **planner** (strongest reasoning) | you, the coordinator · `architect` (high effort) · `product-manager` · `idea-reviewer` |
| **builder** (fast, cheaper) | `implementer` · `test-engineer` · `researcher` · `context-builder` · `visual-mapper` · `story-writer` · `docs-writer` · `qa-playwright` · `peer-reviewer` · `tool-scout` |
| **reviewer** (strong, fresh context) | `validator` · `security-reviewer` |

A slice's tier can be overridden by a measured, approved rule in `.keelson/memory/project/efficiency.md` (the efficiency loop).

Every sub-agent follows the same protocol: pre-flight before edits, never guess, report small, keep a ledger and relay to a fresh agent near its context budget.

### What gets installed

```
AGENTS.md                 Keelson block (your own content stays outside it)
.keelson/
  playbooks/ roles/ evals/ visual/ scripts/ templates.md   kit files (updated by `keelson update`)
  models.yaml             which real model is planner / builder / reviewer, per tool   ← yours
  profile.md              your stack profile                                             ← yours
  memory/                 team rules, lessons, project context, ideas, approved tools,
                          efficiency rules (memory/project/efficiency.md)                ← yours
  metrics/usage.jsonl     measured sub-agent usage from the Claude Code hook (git-ignored, local)
docs/agent/ACTIVE.md      resume registry for handed-off work                            ← yours
docs/agent/tech-debt.md   quality grades and known debt (garden sweeps)                  ← yours
+ per-tool adapters (below)
```

Files marked *yours* are created once and never overwritten. If you edit a kit file, updates leave your version alone and write `<file>.keelson-new` next to it.

### Tool support

Everything is plain Markdown, so every tool gets the persona, modes, gates and playbooks (ChatGPT gets a shorter version, with the playbooks as knowledge files). Automation depends on what each tool exposes:

| | Claude Code | Codex | OpenCode | Cursor | Copilot | Gemini CLI | ChatGPT |
|---|---|---|---|---|---|---|---|
| Persona | `CLAUDE.md` → `AGENTS.md` | `AGENTS.md` | `AGENTS.md` | `AGENTS.md` + rule | `AGENTS.md` + pointer | `GEMINI.md` pointer | instructions |
| Playbooks | `.keelson/` | `.keelson/` + skill | `.keelson/` | `.keelson/` | `.keelson/` | `.keelson/` | knowledge files |
| Sub-agents with pinned models | ✓ | fresh session | ✓ (`mode: subagent`) | fresh chat | fresh chat | fresh session | fresh chat |
| Guard hooks (dangerous commands, secrets, deploys) | ✓ | – | – | – | – | – | – |
| Read-only roles really can't edit | ✓ | – | ✓ (`permission`) | – | – | – | – |
| 85% context handoff | automatic | self-detected | self-detected | you watch the meter | self-detected | self-detected | self-detected |
| Run-ledger numbers (tokens, tool calls, time per sub-agent) | measured by hook | reported by the agent | reported by the agent | reported by the agent | reported by the agent | reported by the agent | pasted by you |
| Auto-resume after handoff | `SessionStart` hook | `AGENTS.md` rule | rule + `opencode.json` | rule | rule | rule | paste the handoff |

"Self-detected" means the agent watches for drift (fuzzy recall, re-asking settled questions, contradicting decisions). The written rules guide the agent; the real enforcement is GitHub branch protection, secret scanning and the Claude Code hooks, so set those up.

## Configure

- **Models:** edit `.keelson/models.yaml`, then `npx github:abhishek305/keelson update`. Playbooks only ever say *planner*, *builder* and *reviewer*. Run your main session on the planner model at medium effort for big work. Optional `max_turns` per agent sets a hard stop (Claude Code `maxTurns`).
- **Stack:** `npx github:abhishek305/keelson profiles` lists profiles (`generic`, `node-fullstack`, `python-backend`). `generic` learns the stack from your repo. New profiles are very welcome.
- **Team memory:** Keelson drafts the project notes and 3–5 starter rules from your repo for you to approve (say "learn this project" to start it yourself). Corrections add more over time, through PRs.
- **Personal rules:** copy `.keelson/memory/local/*.example.md` (gitignored).

## Does it help?

We measure it against the same agent without Keelson, on 21 scenarios with hidden tests, and publish the results even when they aren't flattering: [bench/RESULTS.md](bench/RESULTS.md). December 2026, a small mock project:

- **The current version passed all the work in 92 of 93 runs** (75 of 76 on a small model, 17 of 17 on a stronger one). All versions together: 291 of 299. Without Keelson: 68 of 79.
- **Security bugs that repeat in several places, small model:** 39 of 39 closed and proven with Keelson, 0 of 6 without. Most of the gap comes from here.
- **Epics with contradictory stories:** Keelson asked first and waited every time (11 of 11). The plain agent started building every time.
- **Clear tasks, strong model:** no difference in the work, and Keelson costs several times as much. For small, clear tasks a plain agent is fine.
- **Not a promise for your code:** one small project, measured in Claude Code only.

Run it on your own repo and tickets: [bench/README.md](bench/README.md).

## What's new

See [CHANGELOG.md](CHANGELOG.md). Design changes are written up first as RFCs in [docs/rfcs/](docs/rfcs/), and [docs/radar.md](docs/radar.md) logs the agent-tooling advances reviewed each week.

## Contributing

Keelson improves the way it asks agents to improve: one specific change at a time, with evidence. Each PR changes one playbook, role or adapter and includes golden-task results from at least one tool. See [CONTRIBUTING.md](CONTRIBUTING.md), the [roadmap](docs/roadmap.md) and [issues](https://github.com/abhishek305/keelson/issues) for ideas and feedback.

## License

[MIT](LICENSE) © Abhishek Ezhava
