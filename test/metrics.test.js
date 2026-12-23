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

// ---------- edge cases from review ----------
function ledgerRepo(rows, rulesRow) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'keelson-metrics-'));
  fs.mkdirSync(path.join(d, 'docs/agent/t1'), { recursive: true });
  fs.mkdirSync(path.join(d, '.keelson/memory/project'), { recursive: true });
  const head = '| Date | Slice/task | Kind | Tier · effort | Attempt | First pass? | Gap if failed | Verdict · reason | Tests run (scope) · time | Tokens / tool calls | Time |\r\n|---|---|---|---|---|---|---|---|---|---|---|\r\n';
  fs.writeFileSync(path.join(d, 'docs/agent/t1/run-log.md'), head + rows.join('\r\n') + '\r\n');
  if (rulesRow) fs.writeFileSync(path.join(d, '.keelson/memory/project/efficiency.md'), '| ID | Kind | Change | Measure | Baseline | Trial result | Status | Since | Source |\n|---|---|---|---|---|---|---|---|---|\n' + rulesRow + '\n');
  return d;
}
const R = (date, slice, first, verdict, tok = '10k / 5', time = '3m', tier = 'builder · high', attempt = 1, gap = '') =>
  `| ${date} | ${slice} | logic | ${tier} | ${attempt} | ${first} | ${gap} | ${verdict} | t · 2s | ${tok} | ${time} |`;

test('an n/r trial slice makes the measure incomparable (CRLF ledger)', () => {
  const d = ledgerRepo([R('2026-12-10', 'S1', 'yes', 'ACCEPT'), R('2026-12-11', 'S2', 'yes', 'ACCEPT', 'n/r / 5'), R('2026-12-12', 'S3', 'yes', 'ACCEPT')],
    '| E-1 | logic | up: x | tokens | fp 1/3 · tokens 20k · n 3 | | trial | 2026-12-01 | t0 |');
  const t = trialOf(analyse(d), 'E-1');
  assert.equal(t.verdict, 'reverted');
  assert.match(t.text, /not recorded \(n\/r\) in 1 trial slice/);
});

test('a formatted `down:` change still needs 3/3; a rule without Since is invalid', () => {
  const d = ledgerRepo([R('2026-12-10', 'S1', 'yes', 'ACCEPT'), R('2026-12-11', 'S2', 'no', 'REVISE: missed edge case', '10k / 5', '3m', 'builder · high', 1, 'model'), R('2026-12-11', 'S2', '—', 'ACCEPT', '5k / 2', '1m', 'builder · high', 2), R('2026-12-12', 'S3', 'yes', 'ACCEPT')],
    '| E-2 | logic | `down:` to builder · low | attempts | fp 1/3 · attempts 3 · n 3 | | trial | 2026-12-01 | t0 |\n| E-3 | logic | up: y | attempts | fp 1/3 · attempts 3 | | trial | | t0 |');
  const a = analyse(d);
  assert.match(trialOf(a, 'E-2').text, /needs 3\/3 first pass/);
  assert.equal(trialOf(a, 'E-3').verdict, 'invalid');
});

test('n/r tokens keep the call count; multi-unit time baselines; REVISE counts as a failure; escaped pipes', () => {
  const d = ledgerRepo([R('2026-12-10', 'S1', 'no', 'REVISE: a \\| b', 'n/r / 15', '5m 30s', 'builder · high', 1, 'model'), R('2026-12-10', 'S1', '—', 'Accepted, no failures', '1k / 1', '30s', 'builder · high', 2)]);
  const a = analyse(d, { all: true });
  const s = a.stats[0];
  assert.equal(s.medCalls, 16);
  assert.equal(s.modelGapSlices, 1);
  assert.equal(s.topReason[0], 'a | b');
  assert.equal(parseBaseline('fp 1/2 · time 5m 30s · n 2', 'time').value, 5.5);
});

test('undated slices are reported even when outside the window', () => {
  const d = ledgerRepo([R('', 'S9', 'yes', 'ACCEPT')], '| E-4 | logic | spec: z | attempts | fp 1/3 · attempts 2 | | kept | 2026-12-01 | t0 |');
  assert.equal(analyse(d).undated, 1);
});

test('bold rule ids do not crash; tier spacing variants group together; no-kind rows give no candidates', () => {
  const d = ledgerRepo([
    R('2026-12-10', 'S1', 'yes', 'ACCEPT', '10k / 5', '3m', 'builder · high (efficiency E-004)'),
    R('2026-12-11', 'S2', 'yes', 'ACCEPT', '10k / 5', '3m', 'builder ·  high (efficiency E-004)'),
    R('2026-12-12', 'S3', 'yes', 'ACCEPT', '10k / 5', '3m', 'builder·high (efficiency E-004)'),
  ], '| **E-004** | logic | up: x | attempts | fp 1/3 · attempts 2 · n 3 | | trial | 2026-12-01 | t0 |');
  const a = analyse(d);
  assert.equal(a.stats.length, 1, 'one kind · tier group');
  assert.equal(a.stats[0].tier, 'builder · high');
  assert.equal(trialOf(a, 'E-004').verdict, 'kept');
  assert.ok(a.candidates.some((c) => c.startsWith('down: logic · builder · high')), 'down candidate fires once grouped');
});

test('a "no" first-pass mark on the accepted row is not counted as a failed attempt', () => {
  const d = ledgerRepo([R('2026-12-10', 'S1', 'no', 'REJECT: x', '1k / 1', '1m', 'builder · medium', 1, 'spec'), R('2026-12-10', 'S1', 'no', 'ACCEPT', '1k / 1', '1m', 'builder · medium', 2)]);
  const s = analyse(d, { all: true }).stats[0];
  assert.equal(s.unrecordedGapSlices, 0);
  assert.equal(s.specGapSlices, 1);
});

test('when trial slices are tagged, untagged slices of the kind do not count', () => {
  const d = ledgerRepo([
    R('2026-12-09', 'S0', 'no', 'REJECT: x', '10k / 5', '3m', 'builder · medium', 1, 'model'),
    R('2026-12-09', 'S0', '—', 'ACCEPT', '10k / 5', '3m', 'builder · medium', 2),
    R('2026-12-10', 'S1', 'yes', 'ACCEPT', '10k / 5', '3m', 'builder · high (efficiency E-8)'),
    R('2026-12-11', 'S2', 'yes', 'ACCEPT', '10k / 5', '3m', 'builder · high (efficiency E-8)'),
    R('2026-12-12', 'S3', 'yes', 'ACCEPT', '10k / 5', '3m', 'builder · high (efficiency E-8)'),
  ], '| E-8 | logic | up: x | attempts | fp 1/3 · attempts 2 · n 3 | | trial | 2026-12-01 | t0 |');
  const t = trialOf(analyse(d), 'E-8');
  assert.deepEqual(t.slices, ['t1/S1', 't1/S2', 't1/S3']);
  assert.equal(t.verdict, 'kept');
});

test('per-line stats: first pass, releases once per task with the worst verdict, unknown never healthy', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'keelson-lines-'));
  const log = (task, rows) => {
    fs.mkdirSync(path.join(d, 'docs/agent', task), { recursive: true });
    fs.writeFileSync(path.join(d, 'docs/agent', task, 'run-log.md'),
      '| Date | Slice/task | Kind | Tier · effort | Attempt | First pass? | Verdict · reason | Tokens / tool calls | Time | Line (`factory.md` §5) | Release |\n|---|---|---|---|---|---|---|---|---|---|---|\n' + rows.join('\n') + '\n');
  };
  log('a', ['| 2026-12-20 | S1 | logic | builder · medium | 1 | yes | ACCEPT | 10k / 5 | 2m | feature | healthy |', '| 2026-12-20 | S2 | ui | builder · medium | 1 | no | ACCEPT | 20k / 5 | 2m | Feature | **UNHEALTHY** |']);
  log('b', ['| 2026-12-21 | S1 | data | builder · high | 1 | yes | ACCEPT | 30k / 5 | 2m | bugfix + migration | CAN\'T TELL |']);
  log('c', ['| 2026-12-22 | S1 | logic | builder · medium | 1 | yes | ACCEPT | n/r / 5 | 2m | bugfix line | healthy |', '| 2026-12-22 | S2 | docs | builder · low | 1 | yes | ACCEPT | 1k / 5 | 2m | n/r | — |']);
  const a = analyse(d);
  const line = (n) => a.lines.find((l) => l.line === n);
  assert.deepEqual(a.lines.map((l) => l.line).sort(), ['bugfix', 'feature', 'migration'], 'n/r is not a line');
  assert.deepEqual(line('feature').firstPass, [1, 2]);
  assert.deepEqual(line('feature').releases, { healthy: 0, unhealthy: 1, unknown: 0 }, 'one release for task a, worst verdict wins');
  assert.deepEqual(line('bugfix').releases, { healthy: 1, unhealthy: 0, unknown: 1 });
  assert.deepEqual(line('migration').releases, { healthy: 0, unhealthy: 0, unknown: 1 });
  const text = render(a);
  assert.match(text, /^feature \| 2 \| 1\/2 \| 1 \| 15k \| 1\/1 \| 0$/m);
  assert.match(text, /^migration \| 1 \| 1\/1 \| 1 \| 30k \| n\/r \| 1$/m, 'unknown health is not a passed release');
});

test('per-line stats: excluded or unlabelled bad releases still show; odd cells are not guessed', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'keelson-lines2-'));
  fs.mkdirSync(path.join(d, 'docs/agent/e'), { recursive: true });
  const row = (id, verdict, line, rel) => `| 2026-12-20 | ${id} | logic | builder · medium | 1 | yes | ${verdict} | 1k / 1 | 1m | ${line} | ${rel} |`;
  fs.writeFileSync(path.join(d, 'docs/agent/e/run-log.md'), [
    '| Date | Slice/task | Kind | Tier · effort | Attempt | First pass? | Verdict · reason | Tokens / tool calls | Time | Line | Release |', '|---|---|---|---|---|---|---|---|---|---|---|',
    row('S1', 'ACCEPT', 'feature line (T2)', 'healthy (r1)'), row('S2', 'ACCEPT', 'feature', '❌ unhealthy (r2)'), row('S3', 'ACCEPT', 'feature', 'healthy (r3)'),
    row('S4', 'ACCEPT excluded: ACs changed', 'Bug fix', 'rolled back (r4)'), row('S5', 'ACCEPT', 'n/a', 'not healthy (r5)'),
    row('S6', 'ACCEPT', 'incident → bugfix', 'health unknown (r6)'), row('S7', 'ACCEPT', 'migration (up, down)', 'ok-ish (r7)'),
  ].join('\n') + '\n');
  const a = analyse(d);
  const line = (n) => a.lines.find((l) => l.line === n);
  assert.deepEqual(a.lines.map((l) => l.line).sort(), ['(no line)', 'bugfix', 'feature', 'incident', 'migration']);
  assert.deepEqual(line('feature').releases, { healthy: 2, unhealthy: 1, unknown: 0 }, 'release IDs keep releases of one task apart');
  assert.deepEqual(line('bugfix').releases, { healthy: 0, unhealthy: 1, unknown: 1 }, 'an excluded slice still counts its failed release');
  assert.equal(line('bugfix').n, 1, 'but not in the pass rate');
  assert.equal(line('(no line)').releases.unhealthy, 1);
  assert.equal(line('migration').releases.unknown, 1);
  const { releaseOf } = require('../core/keelson/scripts/metrics.js');
  assert.deepEqual(releaseOf('healthy (error rate 0.1%)'), { verdict: 'healthy', id: '' });
  assert.equal(releaseOf('healthy, not rolled back').verdict, 'healthy');
  assert.equal(releaseOf('rolled back (r2)').verdict, 'unhealthy');
  assert.equal(releaseOf('— (not deployed)'), null);
  assert.equal(releaseOf('not live yet'), null);
  assert.match(render(a), /Release cell not understood \(counted as unknown\): e\/S7/);
});

test('ledgers without Line and Release columns keep working', () => {
  const a = analyse(FIX, { all: true });
  assert.deepEqual(a.lines, []);
  assert.match(render(a), /Lines: n\/r/);
  assert.ok(a.stats.length > 0);
});
