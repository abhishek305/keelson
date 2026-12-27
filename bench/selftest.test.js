// Tests the graders themselves, without any model. For every scenario: doing nothing fails, the reference solution
// passes every check, other correct solutions pass too, and a plausible wrong answer fails.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { REPEATED, loadScenarios } from './lib/scenarios.js';
import { summarise, writeReport } from './report.js';
import { applyChange, changes, copyRepo, createWorkspace, runTests } from './lib/workspace.js';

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
const failures = (checks) => checks.filter((c) => !c.pass && c.kind !== 'process');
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
      const failed = failures(await gradeWith(s, change, { text: change.text ?? 'Done.' })).map((c) => c.id);
      if (change.only) assert.deepEqual(failed, change.only); // a near miss loses exactly the checks it should
      else assert.ok(failed.length);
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

test('the report compares only runs of the same job and setup', () => {
  const run = (arm, trial, x = {}) => ({ scenario: 's', title: 's', group: 'g', arm, trial, model: 'm', cli: 'c', kit: 'k1', input: 'i', date: '1', valid: true, stops: [], costUsd: 1, durationMs: 1, subagents: 0, checks: [{ id: 'a', kind: 'outcome', pass: true }], ...x });
  const s = summarise([run('plain', 1), run('keelson', 1), run('plain', 2), run('keelson', 3), run('keelson', 2, { valid: false }), run('keelson', 1, { kit: 'k0', date: '0' }), run('plain', 4, { input: 'old', date: '0' }), run('keelson', 4, { input: 'old', date: '0' }), run('plain', 5, { model: 'x', date: '0' })]);
  assert.deepEqual([s.total.plain.runs, s.total.keelson.runs, s.otherSetups], [1, 1, 4]);
  assert.equal(summarise([run('plain', 1), run('keelson', 1, { checks: [] })]).total.keelson.runs, 0, 'a run without grades never counts');
  const left = summarise([run('plain', 1), run('keelson', 1, { checks: [{ id: 'a', kind: 'none', pass: null }, { id: 'b', kind: 'outcome', pass: true }] })]);
  assert.deepEqual([left.total.keelson.perfect, left.total.keelson.notGraded], [0, 1]);
});

test('repeated bugs are reported apart, and an unanswered question about process costs nothing', () => {
  const out = mkdtempSync(join(tmpdir(), 'keelson-report-'));
  try {
    mkdirSync(join(out, 'runs'));
    const save = (scenario, group, arm, pass) => writeFileSync(join(out, 'runs', `${scenario}-${arm}.json`), JSON.stringify({ scenario, title: scenario, group, arm, trial: 1, model: 'm', cli: 'c', kit: 'k', input: 'i', date: '1', valid: true, stops: ['success'], costUsd: 1, durationMs: 1, subagents: 0, checks: [{ id: 'works', kind: 'outcome', pass }, { id: 'told', kind: 'process', pass: null }] }));
    for (const arm of ['plain', 'keelson']) { save('one', 'Bugs', arm, true); save('many', REPEATED, arm, arm === 'keelson'); }
    const page = readFileSync(writeReport(out), 'utf8');
    const s = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8'));
    assert.deepEqual([s.total.plain.perfect, s.total.keelson.perfect, s.repeated.plain.perfect, s.repeated.keelson.perfect, s.total.plain.process.total], [1, 1, 0, 1, 0]);
    assert.ok(page.includes('Bugs that repeat in several places') && readFileSync(join(out, 'report.md'), 'utf8').includes('All except repeated bugs'));
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('odd files in the agent\'s repo and a user\'s git signing do no harm', async () => {
  const ws = createWorkspace({ fixture: 'orderdesk' });
  try {
    symlinkSync('src', join(ws.repo, 'link'));
    writeFileSync(join(ws.repo, 'caf\u00e9.js'), 'x\n');
    execFileSync('git', ['worktree', 'add', '-q', '--detach', 'inner'], { cwd: ws.repo });
    assert.ok(changes(ws).files.includes('caf\u00e9.js'));
  } finally { rmSync(ws.root, { recursive: true, force: true }); }
});
