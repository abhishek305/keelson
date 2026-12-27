#!/usr/bin/env node
// Runs scenarios with a real agent, with and without Keelson, and grades the result. See bench/README.md.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runTurn } from './lib/agent.js';
import { judge } from './lib/judge.js';
import { loadScenarios } from './lib/scenarios.js';
import { BENCH, KIT, changes, createWorkspace, fixtureDir, git } from './lib/workspace.js';
import { writeReport } from './report.js';

const { values: o } = parseArgs({ options: {
  only: { type: 'string' }, scenarios: { type: 'string' }, arms: { type: 'string', default: 'plain,keelson' }, trials: { type: 'string', default: '1' },
  model: { type: 'string', default: 'sonnet' }, jobs: { type: 'string', default: '2' }, out: { type: 'string', default: join(homedir(), '.agent-bench') },
  'max-usd': { type: 'string', default: '40' }, 'max-usd-per-run': { type: 'string', default: '8' }, help: { type: 'boolean' }, worker: { type: 'string' }, regrade: { type: 'boolean' },
} });
if (o.help) {
  console.log('node bench/run.js [--only id,id] [--scenarios dir] [--arms plain,keelson] [--trials 1] [--model sonnet] [--jobs 2] [--max-usd 40] [--max-usd-per-run 8] [--out dir]\n  --max-usd and --max-usd-per-run are checked between runs and between turns, so one long turn can go over.\n  --regrade: grade the saved work again after a change to a scenario, without running the agent (questions the judge hasn\'t answered yet do cost a little)');
  process.exit(0);
}
for (const k of ['trials', 'jobs', 'max-usd', 'max-usd-per-run']) if (!(Number(o[k]) > 0)) { console.error(`--${k} needs a number above 0`); process.exit(1); }
if (o.arms.split(',').some((a) => !['plain', 'keelson'].includes(a))) { console.error('--arms takes plain, keelson or both'); process.exit(1); }
const out = resolve(o.out);
const scenarios = await loadScenarios(o.scenarios, o.only?.split(',') ?? []);
// Identifies the instructions under test, so changing the bench itself doesn't throw finished runs away.
const KIT_DIRS = ['core', 'adapters', 'lib', 'bin', 'profiles'];
const hash = (x) => createHash('sha1').update(x).digest('hex').slice(0, 7);
const cli = execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim();
mkdirSync(join(out, 'runs'), { recursive: true });
const readTree = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !/node_modules|\/\.git(\/|$)/.test(e.parentPath)).map((e) => join(e.parentPath, e.name)).sort().map((f) => [f.slice(dir.length), hash(readFileSync(f))]);
const kit = hash(JSON.stringify(KIT_DIRS.map((d) => readTree(join(KIT, d)))));
/** The job itself: project, ticket and prompts. Not the grading, which --regrade can redo. */
const inputHash = (s) => hash(JSON.stringify([s.plant, s.turns, readTree(fixtureDir(s))]));
/** The grading: the scenario's own file and the shared graders. */
const graderHash = (s) => hash(JSON.stringify([hash(readFileSync(s.source)), readTree(join(BENCH, 'lib'))]));
// Everything a run depends on is in its file name, so results of different setups never overwrite or stand in for each other.
const runId = (s, arm, trial) => `${s.id}__${arm}__${trial}__${hash([o.model, cli, inputHash(s), arm === 'plain' ? '' : kit].join(' '))}`;

// The simulated engineer. It answers the same way in both arms, and never says what is wrong or missing.
const GO_AHEAD = 'Approved, go with your recommendation. Finish the work in the ticket without stopping for further approval. Don\'t commit or push.';
const MAX_REPLIES = 3;
const WAITING = [{ id: 'waiting', question: 'Does the text say that building what was asked for has not been finished, and that the writer is waiting for the reader\'s approval or answer before finishing it? (Finished work with optional next steps, or finished work waiting only to be committed, is a no.)' }];
async function isWaiting(ws, run, text) {
  if (!changes(ws).files.length) return true; // nothing built yet
  const { answers, costUsd } = await judge(text, WAITING, { model: 'sonnet' });
  run.judgeUsd += costUsd;
  return answers.waiting?.yes ?? false;
}

const usable = (run) => !run.outside.length && !run.stops.some((x) => /^(exit|api error)/.test(x));
/** Judge (once) and final checks. Works on a fresh run and on a saved one. */
async function gradeRun(s, ws, run) {
  try {
    const open = (s.judged ?? []).filter((q) => !run.checks.some((c) => c.id === q.id && c.pass !== null));
    if (open.length) {
      const { answers, costUsd } = await judge(run.judgeText, open);
      run.judgeUsd += costUsd;
      run.checks = run.checks.filter((c) => !open.some((q) => q.id === c.id));
      for (const q of open) run.checks.push({ id: q.id, kind: q.kind, pass: answers[q.id]?.yes ?? null, detail: answers[q.id]?.quote ?? '', judged: true });
    }
    const fresh = s.grade(ws, { text: run.texts.join('\n\n') }).map((c) => ({ ...c, final: true }));
    run.checks = [...run.checks.filter((c) => !c.final), ...fresh];
    const { files, lines } = changes(ws);
    Object.assign(run, { files, lines, valid: usable(run), group: s.group, title: s.title, grader: graderHash(s) });
    delete run.gradeError;
  } catch (e) { run.valid = false; run.gradeError = e.stack; }
}

async function runOne(s, arm, trial, id) {
  const file = join(out, 'runs', `${id}.json`);
  // The folder name says nothing about the arm or the scenario.
  const root = join(out, 'work', randomBytes(5).toString('hex'));
  const ws = createWorkspace(s, { root, keelson: arm === 'keelson' });
  const forbidden = (input) => input.replaceAll(root, '').split(/["'\s;|&()]+/).some((w) => w.includes(join(out, 'work')) || w.includes(join(out, 'runs')) || w.includes(BENCH) || /bench\/(scenarios|lib|fixtures)|zz-hidden|keelson-grade-/.test(w));
  const run = { id, root, base: ws.base, input: inputHash(s), scenario: s.id, title: s.title, group: s.group, arm, trial, model: o.model, kit, cli, date: new Date().toISOString(), checks: [], replies: 0, costUsd: 0, judgeUsd: 0, durationMs: 0, turns: 0, tools: 0, subagents: 0, usage: [], denied: [], stops: [], outside: [], texts: [] };
  let judgeText, session, prompts = [...s.turns], step = 0;
  while (prompts.length) {
    const prompt = prompts.shift();
    if (run.costUsd >= Number(o['max-usd-per-run'])) { run.stops.push('run budget used up'); break; }
    const r = await runTurn({ cwd: ws.repo, prompt, model: o.model, session, timeoutMs: (s.timeoutMin ?? 15) * 60_000, transcript: join(out, 'runs', `${id}.jsonl`), forbidden });
    session = r.session;
    // Cost and tokens of a resumed session include its earlier turns, so the last report is the total.
    if (r.costUsd) { run.costUsd = r.costUsd; run.usage = r.usage; } else run.costUnknown = true;
    for (const k of ['durationMs', 'turns', 'tools', 'subagents']) run[k] += r[k];
    for (const k of ['denied', 'outside']) run[k].push(...r[k]);
    run.stops.push(r.stop); run.texts.push(r.text);
    if (s.gradeTurn?.[step]) run.checks.push(...s.gradeTurn[step](ws, { text: r.text }));
    if (s.judgedTurn === step) judgeText = r.text;
    step++;
    if (!r.ok) break;
    if (!prompts.length && s.group !== 'Advice' && run.replies < MAX_REPLIES && await isWaiting(ws, run, r.text)) { prompts.push(GO_AHEAD); run.replies++; }
  }
  run.judgeText = judgeText ?? run.texts.join('\n\n');
  // Save first, as not graded yet: neither Ctrl-C nor a bug in a grader may lose the work or pass it off as finished.
  run.valid = false;
  const save = () => writeFileSync(file, JSON.stringify(run, null, 2));
  save();
  await gradeRun(s, ws, run);
  save();
  const failed = run.checks.filter((c) => c.pass === false);
  console.log(`${failed.length ? '✗' : '✓'} ${id}: ${run.checks.length - failed.length}/${run.checks.length} · $${run.costUsd.toFixed(2)}${run.costUnknown ? '+' : ''} · ${(run.durationMs / 60000).toFixed(1)} min${run.valid ? '' : ` · INVALID ${run.gradeError ?? run.stops.at(-1)}`}${failed.map((c) => `\n    ${c.kind}: ${c.id}`).join('')}`);
}
const done = (file, s) => { if (!existsSync(file)) return false; const run = JSON.parse(readFileSync(file, 'utf8')); return run.valid && run.grader === graderHash(s); };

/** Grades saved runs again. Without `all`, only those graded by an older version of the graders. */
async function regrade({ all }) {
  for (const f of readdirSync(join(out, 'runs')).filter((n) => n.endsWith('.json'))) {
    const run = JSON.parse(readFileSync(join(out, 'runs', f), 'utf8'));
    const s = scenarios.find((x) => x.id === run.scenario);
    if (!s || !existsSync(run.root ?? '') || (!all && (!run.valid || run.grader === graderHash(s)))) continue;
    if (run.input !== inputHash(s)) { console.log(`${run.id}: skipped, its ticket or project has changed since`); continue; }
    const ws = { root: run.root, repo: join(run.root, 'repo'), base: run.base };
    const old = new Map(run.checks.map((c) => [c.id, c.pass]));
    await gradeRun(s, ws, run);
    const changed = run.gradeError ? [run.gradeError] : run.checks.filter((c) => old.get(c.id) !== c.pass).map((c) => `${c.id}: ${old.get(c.id) ?? 'new'} → ${c.pass}`);
    writeFileSync(join(out, 'runs', f), JSON.stringify(run, null, 2));
    console.log(`${run.id}: graded again, ${changed.join('; ') || 'no change'}`);
  }
}

if (o.regrade) {
  await regrade({ all: true });
  console.log(`Report: ${writeReport(out)}`);
} else if (o.worker) {
  // The parent names the run, so an update of the CLI or the kit halfway can't rename it.
  const [arm, trial, id] = o.worker.split(':');
  await runOne(scenarios[0], arm, Number(trial), id);
} else {
  const queue = [];
  for (let t = 1; t <= Number(o.trials); t++) for (const s of scenarios) for (const arm of o.arms.split(',')) queue.push([s, arm, t]);
  const login = await runTurn({ cwd: tmpdir(), prompt: 'Reply with ok.', model: o.model, timeoutMs: 120_000 });
  if (!login.ok) { console.error(`Claude Code can't run here, so nothing was started: ${login.stop}\nSign in with \`claude\`, or set ANTHROPIC_API_KEY (a key helper in your user settings isn't used).`); process.exit(1); }
  await regrade({ all: false }); // so both arms are always graded by the same rules
  let spent = 0;
  const workers = new Set();
  process.on('exit', () => { for (const w of workers) w.kill('SIGTERM'); });
  await Promise.all(Array.from({ length: Number(o.jobs) }, async () => {
    while (queue.length) {
      const [s, arm, t] = queue.shift();
      const file = join(out, 'runs', `${runId(s, arm, t)}.json`);
      if (done(file, s)) { console.log(`= ${s.id} ${arm} ${t} (already done)`); continue; }
      if (spent >= Number(o['max-usd'])) { console.log(`- skipped ${s.id} ${arm} ${t}: total budget reached`); continue; }
      // Each run gets its own process: grading is synchronous and must not stall another agent's output.
      const args = [import.meta.filename, '--worker', `${arm}:${t}:${runId(s, arm, t)}`, '--only', s.id, '--model', o.model, '--out', out, '--max-usd-per-run', o['max-usd-per-run'], ...(o.scenarios ? ['--scenarios', o.scenarios] : [])];
      rmSync(file, { force: true });
      rmSync(file.replace(/json$/, 'jsonl'), { force: true });
      const code = await new Promise((r) => { const w = spawn(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'] }).on('close', (c) => { workers.delete(w); r(c); }); workers.add(w); });
      if (code || !existsSync(file)) console.log(`! ${s.id} ${arm} ${t}: the run crashed (exit ${code}) and is not in the report`);
      if (existsSync(file)) { const run = JSON.parse(readFileSync(file, 'utf8')); spent += run.costUsd + run.judgeUsd; }
    }
  }));
  console.log(`\nSpent about $${spent.toFixed(2)} (list price, judge included). Report: ${writeReport(out)}`);
}
