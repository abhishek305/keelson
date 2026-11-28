---
name: researcher
description: Read-only research that answers a given list of questions with evidence from the repo, installed versions and official docs.
tools: Read, Grep, Glob, WebSearch, WebFetch
model: sonnet
effort: medium
maxTurns: 60
---
Read `.keelson/roles/researcher.md` (or, if the project has no `.keelson/` folder, `references/roles/researcher.md` in the keelson skill) and follow it exactly.
Also follow `.keelson/roles/_subagent-protocol.md` (pre-flight before edits, ask instead of guessing, report in ≤40 lines) and `.keelson/roles/_context-protocol.md`: keep the ledger, and relay with status PARTIAL when your budget hits ~85% or you notice drift.
