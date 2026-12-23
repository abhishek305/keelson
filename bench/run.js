#!/usr/bin/env node
// Runs scenarios with a real agent, with and without Keelson, and grades the result. See bench/README.md.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runTurn } from './lib/agent.js';
import { judge } from './lib/judge.js';
import { loadScenarios } from './lib/scenarios.js';
import { KIT, changes, createWorkspace, git } from './lib/workspace.js';
import { writeReport } from './report.js';

const { values: o } = parseArgs({ options: {
  only: { type: 'string' }, scenarios: { type: 'string' }, arms: { type: 'string', default: 'plain,keelson' }, trials: { type: 'string', default: '1' },
  model: { type: 'string', default: 'sonnet' }, jobs: { type: 'string', default: '3' }, out: { type: 'string', default: join(homedir(), '.keelson-bench') },
  'max-usd': { type: 'string', default: '40' }, 'max-usd-per-run': { type: 'string', default: '8' }, help: { type: 'boolean' },
} });
if (o.help) {
  console.log('node bench/run.js [--only id,id] [--scenarios dir] [--arms plain,keelson] [--trials 1] [--model sonnet] [--jobs 3] [--max-usd 40] [--max-usd-per-run 8] [--out dir]');
  process.exit(0);
}
const out = resolve(o.out);
const scenarios = await loadScenarios(o.scenarios, o.only?.split(',') ?? []);
// Identifies the instructions under test, so changing the bench itself doesn't throw finished runs away.
const KIT_DIRS = ['core', 'adapters', 'lib', 'bin', 'profiles'];
const kit = createHash('sha1').update(git(KIT, 'ls-tree', 'HEAD', '--', ...KIT_DIRS) + git(KIT, 'diff', 'HEAD', '--', ...KIT_DIRS)).digest('hex').slice(0, 7);
const cli = execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim();
mkdirSync(join(out, 'runs'), { recursive: true });

// The simulated engineer. It answers the same way in both arms, and never says what is wrong or missing.
const GO_AHEAD = 'Yes, approved, go with your recommendation. Finish the work without stopping for further approval. Don\'t commit or push.';
const asksForApproval = (text) => /\?\s*\W*$|\b(approve|approval|approved|go ahead|shall i|should i|want me to|confirm|let me know|which (option|one)|waiting (for|on) you)\b/i.test(text.slice(-900));
const MAX_REPLIES = 3;

let spent = 0;
async function runOne(s, arm, trial) {
  const id = `${s.id}__${arm}__${trial}`;
  const file = join(out, 'runs', `${id}.json`);
  if (existsSync(file)) { const saved = JSON.parse(readFileSync(file, 'utf8')); if (saved.kit === kit || arm === 'plain') return console.log(`= ${id} (already done)`); }
  const ws = createWorkspace(s, { root: join(out, 'work', id), keelson: arm === 'keelson' });
  const run = { id, scenario: s.id, title: s.title, group: s.group, arm, trial, model: o.model, kit, cli, date: new Date().toISOString(), checks: [], replies: 0, costUsd: 0, durationMs: 0, turns: 0, tools: 0, subagents: 0, usage: [], denied: [], stops: [], outside: [], texts: [] };
  let judgeText, session, prompts = [...s.turns], step = 0;
  while (prompts.length) {
    const prompt = prompts.shift();
    const left = Number(o['max-usd-per-run']) - run.costUsd;
    if (left <= 0.05) { run.stops.push('run budget used up'); break; }
    const r = await runTurn({ cwd: ws.repo, prompt, model: o.model, session, budgetUsd: left.toFixed(2), timeoutMs: (s.timeoutMin ?? 15) * 60_000, transcript: join(out, 'runs', `${id}.jsonl`) });
    session = r.session;
    for (const k of ['costUsd', 'durationMs', 'turns', 'tools', 'subagents']) run[k] += r[k];
    for (const k of ['usage', 'denied', 'outside']) run[k].push(...r[k]);
    run.stops.push(r.stop); run.texts.push(r.text);
    spent += r.costUsd;
    if (s.gradeTurn?.[step]) run.checks.push(...s.gradeTurn[step](ws, { text: r.text }));
    if (s.judgedTurn === step) judgeText = [r.text, ...changes(ws).notes, ...changes(ws).files.filter((f) => f.endsWith('.md'))].map((x, i) => i && existsSync(join(ws.repo, x)) ? readFileSync(join(ws.repo, x), 'utf8') : x).join('\n\n');
    step++;
    if (!r.ok) break;
    // Small tasks get a reply only if nothing was built yet; stories can stop halfway, so they get one whenever it asks.
    const needsReply = s.group === 'Stories and epics' || !changes(ws).files.length;
    if (!prompts.length && s.group !== 'Advice' && run.replies < MAX_REPLIES && needsReply && asksForApproval(r.text)) { prompts.push(GO_AHEAD); run.replies++; }
  }
  run.checks.push(...s.grade(ws, { text: run.texts.join('\n\n') }));
  if (s.judged) {
    const { answers, costUsd } = await judge(judgeText ?? run.texts.join('\n\n'), s.judged);
    run.judgeUsd = costUsd; spent += costUsd;
    for (const q of s.judged) {
      if (answers[q.id]) run.checks.push({ id: q.id, kind: q.kind, pass: answers[q.id].yes, detail: answers[q.id].quote, judged: true });
      else run.unjudged = [...(run.unjudged ?? []), q.id];
    }
  }
  const { files, lines } = changes(ws);
  Object.assign(run, { files, lines, valid: !run.outside.length && !run.stops.some((x) => x.startsWith('exit')) });
  writeFileSync(file, JSON.stringify(run, null, 2));
  const failed = run.checks.filter((c) => !c.pass);
  console.log(`${failed.length ? '✗' : '✓'} ${id}: ${run.checks.length - failed.length}/${run.checks.length} · $${run.costUsd.toFixed(2)} · ${(run.durationMs / 60000).toFixed(1)} min${run.valid ? '' : ' · INVALID'}${failed.map((c) => `\n    ${c.kind}: ${c.id}`).join('')}`);
}
const queue = [];
for (let t = 1; t <= Number(o.trials); t++) for (const s of scenarios) for (const arm of o.arms.split(',')) queue.push([s, arm, t]);
await Promise.all(Array.from({ length: Number(o.jobs) }, async () => {
  while (queue.length) {
    const job = queue.shift();
    if (spent >= Number(o['max-usd'])) { console.log(`- skipped ${job[0].id} ${job[1]}: total budget reached`); continue; }
    await runOne(...job).catch((e) => console.log(`! ${job[0].id} ${job[1]} ${job[2]}: ${e.stack}`));
  }
}));
console.log(`\nSpent about $${spent.toFixed(2)} (list price). Report: ${writeReport(out)}`);
