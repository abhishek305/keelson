'use strict';
// Tests for core/keelson/scripts/metrics.js: the efficiency loop's arithmetic (playbooks/efficiency.md §4–5).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { analyse, render, parseBaseline, minutes, qty } = require('../core/keelson/scripts/metrics.js');

const FIX = path.join(__dirname, 'fixtures', 'metrics', 'repo');

function copyFixture(rulesRow) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'keelson-metrics-'));
  fs.cpSync(FIX, d, { recursive: true });
  if (rulesRow !== undefined) {
    const f = path.join(d, '.keelson/memory/project/efficiency.md');
    const head = '| ID | Kind | Change | Measure | Baseline | Trial result | Status | Since | Source |\n|---|---|---|---|---|---|---|---|---|\n';
    fs.writeFileSync(f, '# Efficiency rules\n' + head + rulesRow + '\n');
  }
  return d;
}
const trialOf = (a, id) => a.trials.find((t) => t.id === id);

test('parsers: quantities, durations, baselines', () => {
  assert.equal(qty('41k'), 41000);
  assert.equal(qty('1.2M'), 1200000);
  assert.equal(qty('35,460'), 35460);
  assert.equal(qty('n/r'), null);
  assert.equal(minutes('5m 30s'), 5.5);
  assert.equal(minutes('5654ms').toFixed(3), (5654 / 60000).toFixed(3));
  assert.equal(minutes('7'), null, 'bare numbers have no unit and are not guessed');
  assert.deepEqual(parseBaseline('fp 1/4 · attempts 2.25 · n 4', 'attempts'), { fp: [1, 4], value: 2.25 });
  assert.deepEqual(parseBaseline('fp 3/4 · tool_calls 40 · n 4', 'tool_calls'), { fp: [3, 4], value: 40 });
  assert.equal(parseBaseline('fp 3/4 · time 12m', 'time').value, 12);
});

test('window per kind, exclusions and the ≥3 rule', () => {
  const a = analyse(FIX);
  assert.deepEqual(a.excluded, ['ep-2/S7'], 'a slice marked excluded in its log is left out and listed');
  const contract = a.stats.find((s) => s.kind === 'contract');
  assert.equal(contract.tier, 'builder · high', 'only contract slices after the rule date count');
  assert.equal(contract.n, 3);
  assert.equal(contract.eligible, true);
  const ui = a.stats.find((s) => s.kind === 'ui');
  assert.equal(ui.eligible, false, '2 slices are not enough for a retro');
});

test('first pass and fair gap counting', () => {
  const a = analyse(FIX, { all: true });
  const med = a.stats.find((s) => s.kind === 'contract' && s.tier === 'builder · medium');
  assert.deepEqual(med.firstPass, [1, 4]);
  assert.equal(med.modelGapSlices, 2, 'only model gaps are tier evidence');
  assert.equal(med.specGapSlices, 1);
  assert.ok(a.candidates.some((c) => c.startsWith('up: contract · builder · medium')));
  assert.ok(!a.candidates.some((c) => c.startsWith('spec template: contract')), 'one spec-gap slice is not a pattern');
});

test('trial is kept only when all pass, first pass holds and the named measure falls', () => {
  assert.equal(trialOf(analyse(FIX), 'E-004').verdict, 'kept');
});

test('trial is reverted when the first-pass rate falls below baseline', () => {
  const d = copyFixture('| E-004 | contract | up: builder · high | attempts | fp 3/4 · attempts 2.25 · n 4 | | trial | 2026-12-05 | ep-2 |');
  const t = trialOf(analyse(d), 'E-004');
  assert.equal(t.verdict, 'reverted');
  assert.match(t.text, /first pass 2\/3 < baseline 3\/4/);
});

test('trial is reverted when the named measure does not fall (no cherry-picking another measure)', () => {
  const d = copyFixture('| E-004 | contract | up: builder · high | tokens | fp 1/4 · tokens 40k · n 4 | | trial | 2026-12-05 | ep-2 |');
  const t = trialOf(analyse(d), 'E-004');
  assert.equal(t.verdict, 'reverted', 'attempts fell, but the pre-registered measure (tokens) rose');
  assert.match(t.text, /median tokens .* is not below baseline/);
});

test('moving down a tier needs 3/3 first pass', () => {
  const d = copyFixture('| E-004 | contract | down: builder · high to builder · low | attempts | fp 1/4 · attempts 3 · n 4 | | trial | 2026-12-05 | ep-2 |');
  const t = trialOf(analyse(d), 'E-004');
  assert.equal(t.verdict, 'reverted');
  assert.match(t.text, /needs 3\/3 first pass/);
});

test('fewer than 3 trial slices stays a trial; bad rows are flagged', () => {
  const d = copyFixture('| E-006 | docs | down: docs at builder · low | time | fp 1/1 · time 3m · n 1 | | trial | 2026-12-01 | ep-3 |\n| E-007 | ui | scope: ui | speed | fp 2/2 | | trial | 2026-12-01 | ep-2 |');
  const a = analyse(d);
  assert.equal(trialOf(a, 'E-006').verdict, 'trial');
  assert.equal(trialOf(a, 'E-007').verdict, 'invalid');
});

test('no eligible kind prints the one-line "No retro" and no candidates', () => {
  const d = copyFixture('| E-001 | contract | spec: errors field | attempts | fp 1/4 · attempts 2 · n 4 | | kept | 2026-12-31 | ep-3 |');
  const a = analyse(d);
  assert.ok(!a.stats.some((s) => s.eligible));
  assert.match(render(a), /No retro: no kind has 3\+ new slices\./);
  assert.equal(a.candidates.length, 0);
});

test('captured usage is summarised; CLI runs', () => {
  const a = analyse(FIX);
  assert.equal(a.usage.runs, 2);
  assert.equal(a.usage.byType.implementer.tokens, 165000);
  const { execFileSync } = require('node:child_process');
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'core', 'keelson', 'scripts', 'metrics.js'), '--root', FIX, '--json']);
  assert.equal(JSON.parse(out).slices, 11);
});

test('slices tagged for another trial do not count toward this one', () => {
  const d = copyFixture('| E-009 | contract | up: something else | attempts | fp 1/4 · attempts 2 · n 4 | | trial | 2026-12-05 | ep-2 |');
  assert.equal(trialOf(analyse(d), 'E-009').verdict, 'trial', 'ep-3 slices are tagged E-004, so E-009 has 0/3');
});
