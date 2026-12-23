import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Reads the part of YAML that workflows use: maps, lists, inline lists and maps, quoted strings and block text. */
export function parseYaml(text) {
  const lines = text.split('\n');
  let i = 0;
  const indent = (l) => l.match(/^ */)[0].length;
  const blank = (l) => /^\s*(#.*)?$/.test(l);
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
    if (rest.trim() && !/^\s*#/.test(rest)) return scalar(rest);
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

/** Every job that has to succeed before `name` starts. */
export function mustPass(jobs, name, seen = new Set()) {
  for (const n of [jobs[name]?.needs ?? []].flat()) if (!seen.has(n)) { seen.add(n); mustPass(jobs, n, seen); }
  return seen;
}

/** Runs a step's script with an `npm` that always fails. True if the step runs that command and goes red. */
export function goesRed(step, command) {
  if (!step?.run || step.if === false || /false/.test(String(step.if ?? '')) || (step['continue-on-error'] ?? false) !== false) return false;
  const dir = mkdtempSync(join(tmpdir(), 'keelson-step-'));
  try {
    writeFileSync(join(dir, 'npm'), `#!/bin/sh\necho "npm $*" >> "${dir}/log"\ncase "npm $*" in "${command}"*) exit 1;; esac\n`);
    for (const ok of ['playwright', 'npx']) writeFileSync(join(dir, ok), '#!/bin/sh\nexit 0\n');
    for (const f of ['npm', 'playwright', 'npx']) chmodSync(join(dir, f), 0o755);
    // GitHub's own default shell for `run`. A step that sets `shell: bash` also gets pipefail.
    const flags = step.shell === 'bash' ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e'];
    const { status } = spawnSync('bash', [...flags, '-c', step.run], { cwd: dir, env: { PATH: `${dir}:/usr/bin:/bin` }, timeout: 10_000 });
    let log = '';
    try { log = readFileSync(join(dir, 'log'), 'utf8'); } catch { /* npm never ran */ }
    return status !== 0 && log.split('\n').some((l) => l === command || l.startsWith(`${command} `));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
