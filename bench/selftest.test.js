// Tests the graders themselves, without any model. For every scenario: doing nothing fails, the reference solution
// passes every check, and a plausible wrong answer fails.
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import { loadScenarios } from './lib/scenarios.js';
import { applyChange, createWorkspace } from './lib/workspace.js';

async function gradeWith(scenario, change, { text = '', turnText = {} } = {}) {
  const ws = createWorkspace(scenario);
  try {
    const checks = [];
    for (const [turn, grade] of Object.entries(scenario.gradeTurn ?? {})) checks.push(...grade(ws, { text: turnText[turn] ?? '' }));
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
  test(`${s.id}: the reference solution passes every check`, async () => {
    const failed = failures(await gradeWith(s, s.solution, { text: s.solutionText ?? 'Done.', turnText: s.solutionTurnText }));
    assert.deepEqual(failed.map((c) => `${c.id}: ${c.detail.slice(-1200)}`), []);
  });
  for (const [name, change] of Object.entries(s.wrong ?? {})) {
    test(`${s.id}: a wrong answer fails (${name})`, async () => {
      assert.ok(failures(await gradeWith(s, change, { text: change.text ?? 'Done.', turnText: s.solutionTurnText })).length);
    });
  }
}
