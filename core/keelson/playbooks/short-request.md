# Short request (one sentence is enough)

The engineer describes what they want in a sentence or two. The rest is your job, not theirs: don't ask for a longer prompt. Use this for T2, T3 and anything people will look at (UI, docs, reports). T0 and T1 only need steps 4 and 6, in proportion.

1. **Goal.** Say what you understood in one sentence, in their words.
2. **The bar.** Write down the 2–4 things they will look at first, and how you'll check each. Take them from the request, `learner.md`, a reference they gave, or the best comparable part of the repo. They named a detail ("I'll notice if…")? It is on the list, first.
3. **Check-ins.** Read from the request how they want to work, and say it in one line:
   - Nothing said: the gates (G1–G8) as usual.
   - "Make your best call", "flag it at the end", "don't stop to ask": their words settle the open questions, with your recommendation as the answer, and approve G1–G4 up to working, uncommitted code. Write each call down as you make it: what was open, what you chose, how hard it is to change. Still stop for anything section 2 of `AGENTS.md` protects (commits, pushes, installs, external writes, destructive commands), for a new cost, and when a wrong guess would lose data, move money, or give someone more access. T3 keeps its team and reviews; only the waiting goes.
4. **Look at it yourself.** Get a rough version working end to end first. Then after every change look at the real thing, not only the code: open the page and take a screenshot (small and large window), call the endpoint, read the generated file, run the command. Compare with the bar and the reference, fix what is off, look again. Stop when a look finds nothing new. Three rounds without progress: say so (`harness.md`).
5. **Second opinion.** You are generous with your own work. The reviewer (`build-and-ship.md` → G5) gets their request word for word, the bar as acceptance criteria if there are no others, and the result, and is asked what needs the most work.
6. **Hand over for the last look.** End with "Hand-over" from `templates.md`: where to look first, the calls you made, what you couldn't check. Never leave a section out because it is uncomfortable; "nothing" is a fine answer if it's true.
