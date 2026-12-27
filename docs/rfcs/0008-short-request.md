# RFC 0008: A short request is enough

- **Status:** accepted (implemented together with this RFC)
- **Author:** @abhishek305 · **Date:** 2026-12-27

## Problem
People type one sentence. Good guidance exists on what to add for bigger projects ("How to prompt Claude for bigger projects", tips from Alex Albert of Anthropic, posted on LinkedIn in December 2026): keep the idea short, set the bar, say how you'll work together, have the agent check its work as it goes, get a second opinion, take the last look yourself. A kit that needs its users to remember six tips has moved the work to the wrong side.

## Proposal
The engineer does the first and the last tip. Keelson does the ones in between, in the new `playbooks/short-request.md`:

| Tip | Who | What the agent does |
|---|---|---|
| Keep the idea short | Engineer | Never asks for a longer prompt |
| Set the bar | Agent, from their words | Writes down 2–4 things they will look at first, and a check for each |
| Say how you'll work together | Agent reads it from the request | Gates by default; "make your best call and flag it" settles open questions and skips the waiting |
| Check as it goes | Agent | Rough version first, then looks at the real result after every change |
| Second opinion | Agent | The independent reviewer gets the request word for word and the bar |
| Last look | Engineer | Every finished job ends with a hand-over: look here first, calls I made, not checked |

What gets looser, on purpose: when the engineer clearly leaves the decisions to the agent, in this conversation and for this task, that approves G1–G4 up to working, uncommitted code. Before, "gates still apply" left this unclear. Contradictory stories and scope changes in an epic still stop. Section 2 of the persona still holds: commits, pushes, installs, external writes and destructive commands need approval, and so does a guess that could cost money, lose data or widen access.

## Alternatives
- **A prompt guide for people.** Kept short, in the README. It helps only those who read it.
- **Ask for the missing parts.** Slower, and people answer "whatever you think".

## Effect on tools
All. The hand-over line is in the always-loaded persona and in the Claude Code session reminder.

## Evidence plan
Golden tasks 102–104 and the bench scenario `short-idea-gift`.

## Migration
None.
