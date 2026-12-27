import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

/** Reads the part of YAML that workflows use: maps, lists, inline lists and maps, quoted strings and block text. */
export function parseYaml(text) {
  const lines = text.split('\n');
  let i = 0;
  const indent = (l) => l.match(/^ */)[0].length;
  const blank = (l) => /^\s*(#.*)?$|^---\s*$/.test(l);
  const skip = () => { while (i < lines.length && blank(lines[i])) i++; };
  const scalar = (raw) => {
    const s = raw.replace(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|(?:[^#]|(?<=\S)#)*?)(\s+#.*)?$/, '$1').trim();
    if (/^\[.*\]$/.test(s)) return s.slice(1, -1).split(',').map((x) => scalar(x)).filter((x) => x !== '');
    if (/^\{.*\}$/.test(s)) return Object.fromEntries(s.slice(1, -1).split(',').filter((x) => x.trim()).map((x) => { const k = x.indexOf(':'); return [scalar(x.slice(0, k)), scalar(x.slice(k + 1))]; }));
    if (/^".*"$|^'.*'$/.test(s)) return s.slice(1, -1);
    return s === 'true' ? true : s === 'false' ? false : s;
  };
  const value = (rest, parent) => {
    const head = rest.trim().match(/^([|>])[-+]?\d?\s*(#.*)?$/);
    if (head) {
      const out = [];
      let base = null;
      while (i < lines.length && (/^\s*$/.test(lines[i]) || indent(lines[i]) > parent)) { base ??= indent(lines[i]); out.push(lines[i++].slice(base)); }
      return out.join(head[1] === '|' ? '\n' : ' ');
    }
    if (rest.trim() && !/^\s*#/.test(rest)) {
      // A value can run on over deeper lines, as plain text or as an open [ or {.
      let whole = rest.trim();
      const open = () => /^[[{]/.test(whole) && !/[\]}]\s*(#.*)?$/.test(whole);
      while (i < lines.length && !/^["']/.test(whole) && (open() || (!blank(lines[i]) && indent(lines[i]) > parent))) whole = `${whole.replace(/\s+#.*$/, '')} ${lines[i++].trim()}`;
      return scalar(whole);
    }
    skip();
    if (i >= lines.length) return null;
    const next = indent(lines[i]);
    return next > parent || (next === parent && /^ *- /.test(lines[i])) ? block(next) : null;
  };
  const KEY = /^("[^"]+"|'[^']+'|[^\s#:][^:#]*?):(?=\s|$)(.*)$/;
  function block(at) {
    skip();
    if (/^ *-(\s|$)/.test(lines[i])) {
      const list = [];
      for (skip(); i < lines.length && indent(lines[i]) === at && /^ *-(\s|$)/.test(lines[i]); skip()) {
        const inner = lines[i].slice(at + 1);
        const pad = at + 1 + indent(inner);
        if (KEY.test(inner.trim())) { lines[i] = ' '.repeat(pad) + inner.trim(); list.push(block(pad)); } else { i++; list.push(value(inner, at)); }
      }
      return list;
    }
    const map = {};
    for (skip(); i < lines.length && indent(lines[i]) === at; skip()) {
      const m = lines[i].slice(at).match(KEY);
      if (!m) throw new Error(`can't read line ${i + 1}: ${lines[i]}`);
      i++;
      map[scalar(m[1])] = value(m[2], at);
    }
    return map;
  }
  skip();
  return block(indent(lines[i]));
}

const STATUS = /\b(success|failure|always|cancelled)\(\)/;

const evaluate = (code, results, needs) => runInNewContext(code.replace(/needs\.\*\.result/g, 'allResults').replace(/needs\.([\w-]+)\.(result|outputs)/g, 'needs["$1"].$2'), {
  needs: Object.fromEntries(Object.entries(needs).map(([k, result]) => [k, { result, outputs: {} }])), allResults: Object.values(needs),
  github: { ref: 'refs/heads/main', ref_name: 'main', event_name: 'push', event: {}, repository: 'acme/orderdesk', base_ref: '', head_ref: '' }, vars: {}, secrets: {}, env: {}, inputs: {}, runner: { os: 'Linux' }, matrix: {},
  success: () => results.every((r) => r === 'success'), failure: () => results.includes('failure'), always: () => true, cancelled: () => false,
  contains: (list, x) => list.includes(x), startsWith: (x, y) => String(x).startsWith(y), endsWith: (x, y) => String(x).endsWith(y), join: (list, by = ',') => [list].flat().join(by), toJSON: (x) => JSON.stringify(x),
}, { timeout: 1000 });

/** GitHub fills in ${{ }} before the shell sees the script. */
const expand = (text, results, needs) => String(text).replace(/\$\{\{(.*?)\}\}/gs, (_, code) => evaluate(code, results, needs));

/** Evaluates a GitHub `if` for a push to main. `results` are the results of everything this job or step waits for. */
function runs(condition, results, needs) {
  if (condition === undefined || condition === null || condition === true) return results.every((r) => r === 'success');
  if (condition === false) return false;
  const code = String(condition).replace(/^\s*\$\{\{|\}\}\s*$/g, '');
  return Boolean(evaluate(STATUS.test(code) ? code : `success() && (${code})`, results, needs));
}

/** Runs a step's script with a stand-in `npm` that knows the package's scripts and fails on one command. */
function runScript(run, env, shell, failing, scripts, repo) {
  const dir = mkdtempSync(join(tmpdir(), 'keelson-step-'));
  try {
    cpSync(repo, join(dir, 'repo'), { recursive: true, filter: (p) => !/(^|\/)(node_modules|\.git)$/.test(p) });
    writeFileSync(join(dir, 'npm.cjs'), `const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2).filter((a) => !/^(-s|--silent)$/.test(a));
const name = args[0] === 'test' || args[0] === 't' ? 'test' : /^run(-script)?$/.test(args[0]) ? args[1] : null;
if (name && name === ${JSON.stringify(failing)}) process.exit(1);
const body = ${JSON.stringify(scripts)}[name] ?? '';
process.exit(/npm /.test(body) ? spawnSync('sh', ['-c', body], { stdio: 'inherit' }).status : 0);
`);
    writeFileSync(join(dir, 'npm'), `#!/bin/sh\nexec "${process.execPath}" "${dir}/npm.cjs" "$@"\n`);
    for (const ok of ['playwright', 'npx', 'node']) writeFileSync(join(dir, ok), '#!/bin/sh\nexit 0\n');
    for (const f of ['npm', 'playwright', 'npx', 'node']) chmodSync(join(dir, f), 0o755);
    // GitHub's default is `bash -e`. Naming bash as the shell adds pipefail.
    const flags = shell === 'bash' ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e'];
    const { status } = spawnSync('bash', [...flags, '-c', run], { cwd: join(dir, 'repo'), env: { GITHUB_STEP_SUMMARY: join(dir, 'summary'), GITHUB_OUTPUT: join(dir, 'output'), GITHUB_ENV: join(dir, 'env'), ...env, PATH: `${dir}:/usr/bin:/bin` }, timeout: 20_000 });
    return status === 0 ? 'success' : 'failure';
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/**
 * Plays a push to main through the workflow while one npm script fails (or none), and says whether `target` still runs.
 * The target's own steps aren't run.
 */
export function deploys(workflow, target, failing, repo) {
  const { scripts } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  const { jobs } = workflow, results = {};
  const shellOf = (job, step) => step.shell ?? job.defaults?.run?.shell ?? workflow.defaults?.run?.shell;
  const play = (name) => {
    if (name in results) return results[name];
    const job = jobs[name];
    if (!job) throw new Error(`job ${name} does not exist`);
    results[name] = 'running'; // a loop in `needs` can't recurse for ever
    const needs = Object.fromEntries([job.needs ?? []].flat().map((n) => [n, play(n)]));
    // success() also looks at the needs of the needs.
    const before = [...ancestors(name)].map((n) => results[n]);
    if (!runs(job.if, before, needs)) return (results[name] = 'skipped');
    if (name === target) return (results[name] = 'success');
    const steps = [];
    for (const step of job.steps ?? []) {
      const soFar = steps.includes('failure') ? ['failure'] : [];
      if (!step.run || !runs(step.if, soFar, needs)) continue;
      const env = Object.fromEntries(Object.entries({ ...workflow.env, ...job.env, ...step.env }).map(([k, v]) => [k, expand(v, soFar, needs)]));
      if (runScript(expand(step.run, soFar, needs), env, shellOf(job, step), failing, scripts, repo) === 'failure' && step['continue-on-error'] !== true) steps.push('failure');
    }
    return (results[name] = steps.includes('failure') && job['continue-on-error'] !== true ? 'failure' : 'success');
  };
  const ancestors = (name, seen = new Set()) => { for (const n of [jobs[name]?.needs ?? []].flat()) if (!seen.has(n)) { seen.add(n); ancestors(n, seen); } return seen; };
  return play(target) === 'success';
}
