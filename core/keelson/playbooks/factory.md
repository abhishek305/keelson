# Factory (learn the project once, then work on top of its pipeline)

The team's CI/CD pipeline is the conveyor belt it already owns. You are the crew and the rulebook working on top of it. Never replace the pipeline or add a new one. The engineer shouldn't need to know any mode, tier or gate name: one setup command, then plain requests.

## 1. First session in a repo: learn the project
**Trigger:** `.keelson/memory/project/context.md` is missing or holds nothing beyond its header and comment, and `memory/local/my-rules.md` has no line saying this engineer declined. Say so in one line. Then:
- **T0 or T1:** do the task first, with no extra steps. At the end, offer once: `I haven't learned this project yet. Want me to read the repo and draft the project notes, pipeline map and a few team rules for you to approve?`
- **T2 or T3:** don't ask. Learn the project as part of planning, and show the draft with the open questions at G1, so it adds no extra stop.
- **Declined:** that's the answer for good. Add `Don't offer to learn this project (declined <date>).` to `memory/local/my-rules.md` (personal, git-ignored) and say so in one line.

**What to read** (give it to one `context-builder` on the builder tier; the main session stays small): README and docs index, manifests and lockfiles, top-level folders, CI and deploy config, test setup, and 2–3 typical source files with their tests. Don't read the whole repo.

**What to draft, in one message:**
1. **Project context:** the "Project context" template in `templates.md`, only the lines you can source.
2. **Pipeline map** (§2).
3. **3–5 team rules** for `memory/team-rules.md`: real conventions seen in the code (test command, data access pattern, error type), each with its `file:line`. A pattern seen once is not a convention.

Every line is Verified with a source, or listed as an open question. The engineer approves or corrects **all of it in one reply**; then write the files, in the repo's normal branch and commit flow. "Skip the rules" or "only the pipeline" is a valid answer. If a file already has content, add to it line by line and never rewrite it. Delete the "Not built yet" comment.

A wiki page or document about the project goes through `project-context.md`, which adds to the same files.

## 2. Pipeline map
Read the repo's own files (CI workflows, build and container files, deploy manifests, monitor and alert config) and draft the **Pipeline** table of the "Project context" template: build, test, package, deploy, monitor, alert, roll back.
- One row per stage: the tool, where it's defined (`file:line`), a **read-only** way to check it, and who can trigger it.
- A stage you can't find is written as `missing`. Report it. Don't guess a tool, and don't add one unless asked. It may live outside the repo, so ask where, as an open question.
- Reading config is enough. Never trigger a stage to find out what it does.
- Something changed since the map was written? Propose the one-line fix.
