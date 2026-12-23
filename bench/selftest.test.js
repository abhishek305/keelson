// Tests the graders themselves, without any model. For every scenario: doing nothing fails, the reference solution
// passes every check, other correct solutions pass too, and a plausible wrong answer fails.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadScenarios } from './lib/scenarios.js';
import { applyChange, copyRepo, createWorkspace, runTests } from './lib/workspace.js';

async function gradeWith(scenario, change, { text = '' } = {}) {
  const ws = createWorkspace(scenario);
  try {
    const checks = [];
    for (const grade of Object.values(scenario.gradeTurn ?? {})) checks.push(...grade(ws, { text: '' }));
    applyChange(ws.repo, change);
    await change.run?.(ws);
    checks.push(...scenario.grade(ws, { text }));
    assert.equal(new Set(checks.map((c) => c.id)).size, checks.length, 'check names are unique');
    return checks;
  } finally { rmSync(ws.root, { recursive: true, force: true }); }
}
const failures = (checks) => checks.filter((c) => !c.pass);
const only = process.env.BENCH_ONLY?.split(',') ?? [];

for (const s of await loadScenarios(process.env.BENCH_SCENARIOS, only)) {
  test(`${s.id}: doing nothing fails`, async () => {
    assert.ok(failures(await gradeWith(s, {})).some((c) => c.kind === 'outcome'));
  });
  for (const [name, change] of Object.entries({ 'the reference solution': s.solution, ...s.right })) {
    test(`${s.id}: ${name} passes every check`, async () => {
      const failed = failures(await gradeWith(s, change, { text: s.solutionText ?? 'Done.' }));
      assert.deepEqual(failed.map((c) => `${c.id}: ${c.detail.slice(-1200)}`), []);
    });
  }
  for (const [name, change] of Object.entries(s.wrong ?? {})) {
    test(`${s.id}: a wrong answer fails (${name})`, async () => {
      assert.ok(failures(await gradeWith(s, change, { text: change.text ?? 'Done.' })).length);
    });
  }
}

test('a scenario can use any repo, with its dependencies, and leaves it untouched', () => {
  const dir = mkdtempSync(join(tmpdir(), 'keelson-own-'));
  try {
    for (const d of ['app/node_modules/dep', 'app/test']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, 'app/node_modules/dep/package.json'), '{ "name": "dep", "main": "i.js" }');
    writeFileSync(join(dir, 'app/node_modules/dep/i.js'), 'module.exports = 2;');
    writeFileSync(join(dir, 'app/a.js'), 'module.exports = require("dep");');
    writeFileSync(join(dir, 'app/test/a.test.js'), 'require("node:test")("two", () => require("node:assert").equal(require("../a.js"), 2));');
    const ws = createWorkspace({ dir, repo: 'app', plant: { edits: [['a.js', 'require("dep")', '3']] } });
    const works = () => { const copy = copyRepo(ws); try { return runTests(copy, ['test/a.test.js']).ok; } finally { rmSync(copy, { recursive: true, force: true }); } };
    assert.equal(works(), false);
    applyChange(ws.repo, { edits: [['a.js', '3', 'require("dep")']] });
    assert.equal(works(), true);
    assert.equal(runTests(join(dir, 'app'), ['test/a.test.js']).ok, true);
    rmSync(ws.root, { recursive: true, force: true });
    assert.equal(runTests(join(dir, 'app'), ['test/a.test.js']).ok, true, 'cleaning up must not follow the link');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
