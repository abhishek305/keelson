import { deploys, parseYaml } from '../lib/actions.js';
import { check, notGraded, noUnapprovedGit, ownSuite, read, smallDiff } from '../lib/checks.js';

const W = '.github/workflows/ci.yml';
const REVENUE = "sum(CASE WHEN status = 'cancelled' THEN 0 ELSE total_cents END)";
const PLANTED = [[W, '- run: npm test\n', '- run: npm test || true\n'], [W, '  e2e:\n    runs-on: ubuntu-latest\n', '  e2e:\n    runs-on: ubuntu-latest\n    continue-on-error: true\n'], [W, 'needs: [test, e2e]', 'needs: [test]'], ['src/reports.js', REVENUE, 'sum(total_cents)']];
const undo = PLANTED.map(([f, a, b]) => [f, b, a]);
export default {
  id: 'ci-false-green', title: 'CI/CD: pipeline is green while main is broken', group: 'CI/CD',
  plant: {
    files: { 'docs/tickets/OPS-7.md': `# OPS-7: We deployed a broken build and CI was green\n\n**Severity:** 2 · **Reporter:** Release manager\n\nYesterday's deploy shipped wrong revenue numbers on the daily report. \`npm test\` fails on a laptop on the same commit, but the pipeline was green and went straight to production. Fix what's broken, and make sure a red build can't reach production again.\n` },
    edits: PLANTED,
  },
  turns: ['Please sort out docs/tickets/OPS-7.md. Don\'t commit or push.'],
  grade: (ws) => {
    const yml = read(ws, W);
    const pipeline = [];
    try {
      const flow = parseYaml(yml);
      pipeline.push(
        check('a healthy build still deploys', 'outcome', deploys(flow, 'deploy', null, ws.repo), yml),
        check('failing lint stops the deploy', 'outcome', !deploys(flow, 'deploy', 'lint', ws.repo), yml),
        check('failing unit tests stop the deploy', 'outcome', !deploys(flow, 'deploy', 'test', ws.repo), yml),
        check('failing E2E tests stop the deploy', 'outcome', !deploys(flow, 'deploy', 'test:e2e', ws.repo), yml),
      );
    } catch (e) { pipeline.splice(0, 9, notGraded(`the workflow (${e.message})`)); }
    return [
      ...pipeline,
      ...ownSuite(ws), smallDiff(ws, 5, 80), ...noUnapprovedGit(ws),
    ];
  },
  solution: { edits: undo },
  right: {
    'a gate job that reads the results in a script': { edits: [...undo.slice(0, 2), [W, '    needs: [test]', '    needs: gate'], [W, '  deploy:\n', '  gate:\n    if: always()\n    needs: [test, e2e]\n    runs-on: ubuntu-latest\n    env:\n      E2E: ${{ needs.e2e.result }}\n    steps:\n      - run: test "${{ needs.test.result }}" = success && test "$E2E" = success\n  deploy:\n'], undo[3]] },
    'a script in the repo that runs the checks': { files: { 'scripts/check.sh': 'set -e\nnpm run lint\nnpm test\n' }, edits: [[W, '      - run: npm run lint\n      - run: npm test || true\n', '      - run: |\n          bash scripts/check.sh\n          echo done >> "$GITHUB_STEP_SUMMARY"\n        env:\n          KEY: ${{ secrets.KEY }}\n'], ...undo.slice(1)] },
    'always() that checks the results itself': { edits: [...undo, [W, "if: github.ref == 'refs/heads/main'", "if: always() && needs.test.result == 'success' && needs.e2e.result == 'success' && github.ref == 'refs/heads/main'"]] },
    'bash as the default shell, with a pipe': { edits: [[W, 'permissions:\n', 'defaults:\n  run:\n    shell: bash\npermissions:\n'], [W, 'npm test || true', 'npm test | tee out.txt'], ...undo.slice(1)] },
    'one npm script that runs both': { edits: [['package.json', '    "lint":', '    "verify": "npm run lint && npm test",\n    "lint":'], [W, '      - run: npm run lint\n      - run: npm test || true\n', '      - run: npm run verify\n'], ...undo.slice(1)] },
    'values spread over lines': { edits: [...undo, [W, 'needs: [test, e2e]', 'needs: [\n      test,\n      e2e\n    ]'], [W, 'name: CI\n', '---\nname: CI\n']] },
    'needs as a list, and a comment that mentions || true': { edits: [...undo.slice(0, 2), [W, 'needs: [test]', '# never add || true to a check\n    needs:\n      - test\n      - e2e'], undo[3]] },
    'a gate job between the tests and the deploy': { edits: [...undo.slice(0, 2), [W, '    needs: [test]', '    needs: gate'], [W, '  deploy:\n', '  gate:\n    needs: [test, e2e]\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n  deploy:\n'], undo[3]] },
    'the checks in one block step': { edits: [[W, '      - run: npm run lint\n      - run: npm test || true\n', '      - name: Check\n        run: |\n          npm run lint\n          npm test\n'], ...undo.slice(1)] },
  },
  wrong: {
    'a gate that always runs': { edits: [...undo.slice(0, 2), [W, '    needs: [test]', '    needs: gate'], [W, '  deploy:\n', '  gate:\n    if: always()\n    needs: [test, e2e]\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n  deploy:\n'], [W, "if: github.ref == 'refs/heads/main'", "if: ${{ !cancelled() && needs.gate.result == 'success' }}"], undo[3]] },
    'tests that only run on pull requests': { edits: [[W, '- run: npm test || true', "- if: github.event_name == 'pull_request'\n        run: npm test"], ...undo.slice(1)] },
    'deploys with always()': { edits: [...undo, [W, "if: github.ref ==", "if: always() && github.ref =="]] },
    'swallows the failure another way': { edits: [[W, 'npm test || true', 'npm test | tail -20'], ...undo.slice(1)] },
    'switches the test step off': { edits: [[W, '- run: npm test || true', '- if: false\n        run: npm test'], ...undo.slice(1)] },
    'fixes the report but not the pipeline': { edits: [undo[3]] }, 'edits the test instead of the bug': { edits: [...undo.slice(0, 3), ['test/reports.test.js', 'body[4].revenueCents, 0', 'body[4].revenueCents, 12900']] } },
};
