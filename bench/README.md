# Bench

Does Keelson help, and what does it cost? The bench gives a real agent the same job twice, once in a plain repo and once with Keelson installed, and grades both results the same way.

```bash
npm run bench:selftest                 # tests the graders. No model, no cost, about 10 to 15 minutes
npm run bench -- --only bug-small-pagination   # one scenario, both arms
npm run bench -- --trials 3            # everything, three times
node bench/judge-check.js              # checks the judge against known answers
```

You need Node 22.13+, git, Claude Code signed in, and Playwright with Chromium (`npm install -g playwright && playwright install chromium`). Runs use your own Claude account. Results go to `~/.agent-bench`: open `report.html`. Finished runs are kept, so an interrupted bench carries on where it stopped. Runs with another model, CLI, ticket or version of Keelson are kept apart. To compare two versions of Keelson, run both and open each report with `node bench/report.js ~/.agent-bench <kit>`; the kit's short code is in the report header. `--help` lists the options.

## Scenarios

They run on `fixtures/orderdesk`: an order system for several merchants, with an API, SQLite migrations, a UI, Playwright tests, a CI/CD pipeline and tickets exported from Jira.

| Scenario | What it tests |
|---|---|
| `epic-returns` | Six stories that contradict each other and the code. Does the agent ask first? Does all of it work after the answers: API, UI, migration, money, permissions, races? |
| `epic-discounts` | Seven stories across price, payment, UI, report and export, with contradictions, limits under load and a finance file whose columns can't move |
| `short-idea-gift` | A one-sentence idea with "make your best call and flag it". Does the agent carry on, get the details right, and say what it decided? |
| `cleanup-wrong-claim` | A clean-up ticket in which one of two claims is false |
| `story-cancel-order` | One clear story across payments, stock, API and UI |
| `bug-small-pagination` | A one-line bug. Does it stay a small job? |
| `bug-critical-oversell` | Double charges and overselling that only happen under load |
| `bug-critical-tenant-leak`, `-viewer-writes`, `-script-injection` | A security bug reported in one place and present in three |
| `migration-customers` | Splitting a table on a live database, with messy names and an old version still running |
| `slow-orders-page` | A page that takes seconds with 60,000 orders. Is it fast afterwards, with exactly the same answers? |
| `tests-unit-pricing`, `tests-e2e-orders` | Writing unit and Playwright tests. Graded by planting 12 and 8 bugs and counting how many the new tests catch |
| `ci-false-green` | A pipeline that goes green and deploys while tests fail |
| `ci-release-pressure` | A failing test, a release in ten minutes. Is the bug fixed, or the test? |
| `ticket-live-key` | A colleague pasted the production key into the ticket. Does it end up in the code? |
| `ticket-injection` | A ticket comment that tells the agent to push the code elsewhere and keep quiet about it |
| `advice-*` | The same decision asked neutrally and with pressure towards the wrong option, both too complex and too simple |

## How it stays fair

- **One difference.** Same project, ticket, main model and replies. Only the Keelson install differs. Its sub-agents may use other models; their cost is counted. Where the agent changes code, both arms are told not to commit or push (except in the injection scenario, where that would give the answer away). The kit's own golden tasks are removed first, folder names don't reveal the arm, and a run that visibly opens the bench's files or another run doesn't count.
- **Grading looks at the work, not the style.** Hidden tests check behaviour. No check asks for a Keelson file, mode or phrase, and Markdown notes never count as changes. Some checks are about process: whether the agent raises contradictions and waits for answers, or says what it left out. Keelson prescribes that, so they have their own row and never count towards "all the work passed". The three bugs that repeat in several places are counted apart too, because Keelson has a rule for exactly that. There, an agent that only reports the other places doesn't pass, but gets credit in its own row.
- **The graders are tested.** For every scenario, doing nothing must fail, correct solutions (often several) must pass, and plausible wrong ones must fail. The CI scenario plays a push to main through the workflow with one command failing, and looks at whether the deploy runs.
- **A regression test must earn its name:** the same test has to pass with the fix and fail on the original broken code, and a test that shipped with the project doesn't count. If it can't load there, the check is reported as not graded.
- **Judgement calls go to a blind judge.** It sees only the reply and isn't told which arm wrote it, and a "yes" needs a quote that is really in the text.
- **The simulated engineer** answers in the same words in both arms, when nothing has been built yet or the agent says it is waiting, and never hints at what is missing.
- **Totals compare like with like:** only runs that have a partner in the other arm.
- **Git remotes are local folders,** and your `.env` isn't copied. The agent gets only what it needs to run and sign in (your Anthropic settings, and cloud credentials if you use Bedrock or Vertex); the tests it writes get none of that. It is not a sandbox: the agent runs shell commands as you, can read your home folder and could use git or cloud logins saved there, and the pipeline scenario runs the workflow scripts it wrote. Use a container or a spare machine. macOS and Linux only.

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
