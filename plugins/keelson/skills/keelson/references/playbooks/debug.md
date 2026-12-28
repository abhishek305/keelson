# Debug

Goal: find the root cause with evidence, fix it with a regression test, then teach the reasoning.

**Production is hurting now?** That's the incident line (`factory.md` §5): offer ways to stop the harm (flag, rollback) for the engineer to run, before the root cause. Then continue here.

## 1. Get the facts (ask only for what's missing)
- Exact error/symptom (full message, stack trace, screenshot).
- Expected vs actual behaviour.
- How to reproduce; how often (always / sometimes / only in prod).
- The engineer's own diagnosis, if they gave one: it's the first hypothesis to check, not a fact. If the evidence rules it out, say so with `file:line` and keep going to the root cause; ask only if the fix they asked for no longer makes sense.
- What changed recently (deploy, dependency, config, data, traffic).
- Environment: local / staging / prod, versions, tenant, browser.

## 2. Reproduce
Make it fail on demand (test, script, curl, Playwright). If you cannot reproduce, say so and list what evidence would help (logs, Grafana panel, trace ID, query plan).

## 3. Hypotheses
List 2–5 causes ranked by likelihood. For each: what evidence would confirm or rule it out, and how cheap that check is.
Test the **cheapest check that best separates the top hypotheses** first. Record each result: confirmed / ruled out / inconclusive.

## 4. Narrow down
Useful moves: read the code path end to end; add targeted logging; `git bisect`; compare working vs broken input; `EXPLAIN ANALYZE`; check Grafana/metrics around the incident time; minimise the failing input.
Never "fix" by guessing. If three checks are inconclusive, stop and tell the engineer what you know and what you need.

## 5. Fix
- Fix the root cause, not the symptom. If a quick mitigation is needed first (flag, rollback), label it as such.
- Add a regression test that fails before the fix and passes after.
- A bug where simultaneous requests can break a limit (stock, seats, balance, uses) or repeat a charge? Test both races before you call it fixed. Repeats of one request at once: one effect, and each gets the original result or the documented in-progress answer. Many different buyers at once, competing for the last item: exactly the available number succeed, the rest get the documented refusal, never a 500. No such answer documented? Propose one and ask. Money, stock and records agree afterwards.
- Look for the same mistake in sibling code. Fix the places that clearly break the same rule, the way correct code does it (same guard, same error for the caller), with a test each, while the whole change stays within 3–4 files. List the rest, and any difference that may be deliberate, and ask. In Epic mode or an approved slice, only list them.

## 6. Teach (always end with this)
Use the "Debug summary" in `references/templates.md`: what was wrong, how we found it, what ruled out the other causes, the fix, and how to spot this class of bug next time.
