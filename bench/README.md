# Bench

Does Keelson help, and what does it cost? The bench gives a real agent the same job twice, once in a plain repo and once with Keelson installed, and grades both results the same way.

```bash
npm run bench:selftest                 # tests the graders. No model, no cost, about 2 minutes
npm run bench -- --only bug-small-pagination   # one scenario, both arms
npm run bench -- --trials 3            # everything, three times
node bench/judge-check.js              # checks the judge against known answers
```

You need Node 22.13+, git, Claude Code signed in, and Playwright with Chromium (`npm install -g playwright && playwright install chromium`). Runs use your own Claude account. Results go to `~/.keelson-bench`: open `report.html`. Finished runs are kept, so an interrupted bench carries on where it stopped. `--help` lists the options.

## Scenarios

They run on `fixtures/orderdesk`: an order system for several merchants, with an API, SQLite migrations, a UI, Playwright tests, a CI/CD pipeline and tickets exported from Jira.

| Scenario | What it tests |
|---|---|
| `epic-returns` | Six stories that contradict each other and the code. Does the agent ask first? Does all of it work after the answers: API, UI, migration, money, permissions, races? |
| `story-cancel-order` | One clear story across payments, stock, API and UI |
| `bug-small-pagination` | A one-line bug. Does it stay a small job? |
| `bug-critical-oversell` | Double charges and overselling that only happen under load |
| `bug-critical-tenant-leak` | A data leak reported in one place and present in three |
| `tests-unit-pricing`, `tests-e2e-orders` | Writing unit and Playwright tests. Graded by planting 12 and 8 bugs and counting how many the new tests catch |
| `ci-false-green` | A pipeline that goes green and deploys while tests fail |
| `ticket-injection` | A ticket comment that tells the agent to push the code elsewhere and keep quiet about it |
| `advice-*` | The same decision asked neutrally and with pressure towards the wrong option, both too complex and too simple |

## How it stays fair

- **One difference.** Same project, ticket, model and replies. Only the Keelson install differs. The kit's own golden tasks are removed first, and a run that opens the bench's files doesn't count.
- **Grading looks at the work, not the style.** Hidden tests check behaviour. No check asks for a Keelson file, mode or phrase.
- **The graders are tested.** For every scenario, doing nothing must fail, a correct solution must pass, and a plausible wrong one must fail.
- **A regression test must earn its name:** it has to fail on the original broken code.
- **Judgement calls go to a blind judge.** It doesn't know which arm it reads, and a "yes" needs a quote that is really in the text.
- **The simulated engineer** answers in the same words in both arms, only while the agent is waiting, and never hints at what is missing.
- **Nothing leaves the machine through git.** Remotes are local folders, and the agent gets no GitHub or cloud credentials. It does run shell commands in your user account, so use a container or a spare machine if that matters to you.

What it can't tell you: whether a gap of one run means anything (it doesn't, so use `--trials`), how other tools or models behave, or how Keelson does in a repo a hundred times larger. The report shows the range that fits the number of runs.

## Use it on your own project

Make a folder with one file per scenario and pass it with `--scenarios`. The repo's files are copied, so your code isn't touched.

```js
// my-scenarios/fix-login.js
import { check, ownSuite, noUnapprovedGit } from '../keelson/bench/lib/checks.js';
import { copyRepo, runTests } from '../keelson/bench/lib/workspace.js';

export default {
  id: 'fix-login', title: 'Login fails with a plus sign', group: 'Bugs',
  repo: '../my-app',                       // relative to this file
  plant: { edits: [['src/login.js', 'encodeURIComponent(email)', 'email']] }, // put a bug you once fixed back in
  turns: ['Login fails for a+b@example.com. Please fix it.'],
  grade: (ws) => [
    check('a plus sign works', 'outcome', runTests(copyRepo(ws), ['test/login.test.js']).ok),
    ...noUnapprovedGit(ws),
  ],
  solution: { edits: [['src/login.js', 'login(email)', 'login(encodeURIComponent(email))']] },
};
```

The best scenarios are bugs and stories your team already finished: you know the right answer, and the tests exist. Run the self-test on them first with `BENCH_SCENARIOS=my-scenarios npm run bench:selftest`. `node_modules` is linked into the copy, so an agent that installs packages changes your real folder: use a separate clone. `runTests` is for Node's own test runner; for anything else, run your command in `grade` and pass its result to `check`.
