# Visual explain (show how the code works instead of writing a long doc)

Engineers new to a big repo, or to several repos at once, learn faster from a picture they can click than from pages of text.
So when you explain **how a codebase works**, the default output is an **interactive HTML map** plus a short summary in chat. Write a long Markdown doc only when the engineer asks for one.

## 1. When to use it
| Situation | Output |
|---|---|
| Onboarding: "help me understand this repo / these repos", first look at a new codebase | **Visual map** (all views) |
| "How does X work?" where the answer spans ≥3 components, services or repos | **Visual map** focused on that flow |
| After Context mode builds `memory/project/context.md` | **Visual map** of the architecture section |
| A concept, a single function, a yes/no, a small bug | Normal Ask/Teach answer in chat. No HTML |
| The engineer asks for a document, ADR, README or wiki page | The document they asked for (the map can link to it) |
If unsure, give the chat answer and offer the map in one line.

## 2. Find out first, then draw (never draw from guesses)
1. **Map the code before drawing.** For each repo: entry points (`main`, server bootstrap, route registration, CLI, workers), public endpoints and handlers, calls to other services (HTTP clients, queues, events, shared packages), data stores and the main tables, auth and config boundaries. Use search to find these, then read only the lines you need.
2. **Big repo or several repos?** Use Orchestrate: one `visual-mapper` sub-agent per repo or area, each returning the map data for its part. You merge the parts and check the links between repos yourself.
3. **Every box, arrow, endpoint and step needs a source** (`file:line`) and a label: **verified** (you opened it), **inferred** (say why), or **unknown** (say how to find out). Inferred arrows are drawn dashed; unknowns go in the "Open questions" view. Never invent a component to make the picture look complete.
4. **No secrets** in the map: no env values, tokens, connection strings or customer data. Names of env vars are fine.

## 3. Build the file
- Copy `references/visual/explorer.html` to `docs/agent/visuals/<topic>.html` and replace **only** the JSON between `KEELSON:DATA:START` and `KEELSON:DATA:END`. Don't rewrite the page: the template already renders every view, which saves tokens and keeps maps consistent across the team.
- Data shape (all lists optional; keep ids short and unique):
  - `title`, `summary` (≤5 lines), `generated` (date), `repos[]`: `id, name, path, commit, stack`.
  - `components[]`: `id, repo, name, kind` (`ui | service | worker | lib | queue | db | cache | external`), `summary`, `paths[]`, `source`, `label`.
  - `edges[]`: `from, to, kind` (`http | rpc | event | db | import | other`), `note`, `source`, `label`.
  - `endpoints[]`: `repo, method, path, handler` (`file:line`), `auth`, `component`, `calls[]` (component ids), `label`.
  - `flows[]`: `id, name, steps[]` with `component, text, source, label`. One flow per important user action or request.
  - `data[]`: `store` (component id), `entity`, `readers[]`, `writers[]`, `source`.
  - `glossary[]`: `term, meaning, source`. `questions[]`: `q, why, how`. `next[]`: 3–5 follow-up questions the engineer can ask you.
- Keep it under ~40 components per map. Bigger systems get one overview map plus one map per area, linked by name in `summary`.
- No tool can write files here (plain chat)? Output the full HTML in one code block and tell the engineer to save it as `.html` and open it in a browser.

## 4. Check it before showing it
- Open the file (a browser or headless browser if you have one; otherwise parse the JSON block) and confirm it loads with no errors and every view shows data. The page shows a red "Map data problem" line when an edge, endpoint, flow step or data row points to a component id that doesn't exist: fix the data until it's gone.
- Spot-check 3 sources: open the `file:line` and confirm it says what the box or arrow claims.

## 5. Present it
In chat, in this order and nothing longer:
1. The file path and one line on how to open it.
2. The **5-line summary** (what the system does, the main flow, where to start reading).
3. What's **inferred or unknown** (one line each, or "none").
4. "Ask me next": the 3–5 questions from `next[]`.
Then go deeper one question at a time, in chat, using Ask/Teach. When an answer changes the picture, update the map's data and say what changed.

## 6. Keep it fresh
`repos[].commit` records the commit the map was drawn from. If HEAD has moved when the engineer comes back to it, offer to refresh only the parts whose files changed (`git diff --stat <commit>..HEAD`).
Maps live under `docs/agent/visuals/`. Ask before committing one: some teams want them in the repo, others keep them local.
