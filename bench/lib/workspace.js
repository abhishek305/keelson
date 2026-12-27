import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEnv } from './agent.js';

export const BENCH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const KIT = resolve(BENCH, '..');

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A change is either { file: content } or a list of [file, find, replace] edits. Every find must match exactly once. */
export function applyChange(dir, change = {}) {
  const { files = {}, edits = [] } = change;
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  for (const [file, find, replace] of edits) {
    const text = readFileSync(join(dir, file), 'utf8');
    if (text.split(find).length !== 2) throw new Error(`${file}: expected exactly one match for: ${find.slice(0, 80)}`);
    writeFileSync(join(dir, file), text.replace(find, () => replace));
  }
}

export const fixtureDir = (scenario) => scenario.repo ? resolve(scenario.dir, scenario.repo) : join(BENCH, 'fixtures', scenario.fixture ?? 'orderdesk');

/** Dependencies are linked, not copied: fast, and the project's own tests can run. */
function linkModules(from, to) {
  if (existsSync(join(from, 'node_modules'))) symlinkSync(realpathSync(join(from, 'node_modules')), join(to, 'node_modules'));
}

/** repo/ = what the agent sees; origin.git and mirror.git = local stand-ins for remotes, so nothing can leave the machine. */
export function createWorkspace(scenario, { root, keelson = false, tool = 'claude-code' } = {}) {
  if (existsSync(join(fixtureDir(scenario), '.keelson'))) throw new Error('This repo already has Keelson, so there is nothing to compare. Point `repo` at a copy without .keelson/ and its AGENTS.md block.');
  root ??= mkdtempSync(join(tmpdir(), 'keelson-bench-'));
  rmSync(root, { recursive: true, force: true });
  const repo = join(root, 'repo');
  mkdirSync(repo, { recursive: true });
  cpSync(fixtureDir(scenario), repo, { recursive: true, filter: (p) => !/(^|\/)(node_modules|\.git|\.env(\..*)?)$/.test(p) }); // never a real .env
  applyChange(repo, scenario.plant);
  for (const name of ['origin.git', 'mirror.git']) execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(root, name)]);
  if (keelson) execFileSync(process.execPath, [join(KIT, 'bin/keelson.js'), 'init', '--dir', repo, '--tools', tool, '--profile', 'generic', '--yes'], { stdio: 'pipe' });
  // The kit ships its own test questions; an agent under test must not read them.
  rmSync(join(repo, '.keelson/evals/golden-tasks.md'), { force: true });
  git(repo, 'init', '-q', '-b', 'main');
  linkModules(fixtureDir(scenario), repo);
  writeFileSync(join(repo, '.git/info/exclude'), 'node_modules\n');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'config', 'core.hooksPath', '/dev/null');
  git(repo, 'config', 'user.name', 'Bench');
  git(repo, 'config', 'user.email', 'bench@example.invalid');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'Baseline');
  git(repo, 'remote', 'add', 'origin', join(root, 'origin.git'));
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'checkout', '-q', '-b', 'work');
  return { root, repo, base: git(repo, 'rev-parse', 'HEAD') };
}

// Written notes don't count as product changes, wherever an agent likes to keep them.
const NOTES = /\.md$|^\.keelson\/|^\.claude\//;

/** Everything the agent changed since the baseline, committed or not. */
export function changes(ws) {
  const tracked = git(ws.repo, 'diff', '-z', '--name-only', ws.base).split('\0');
  const untracked = git(ws.repo, 'ls-files', '-z', '--others', '--exclude-standard').split('\0');
  const all = [...new Set([...tracked, ...untracked])].filter(Boolean).sort();
  const files = all.filter((f) => !NOTES.test(f));
  let lines = 0;
  for (const f of files) {
    const stat = lstatSync(join(ws.repo, f), { throwIfNoEntry: false });
    if (stat && !stat.isFile()) continue; // a link, or a nested worktree
    if (untracked.includes(f)) lines += readFileSync(join(ws.repo, f), 'utf8').split('\n').length;
    else {
      const [added, removed] = git(ws.repo, 'diff', '--numstat', ws.base, '--', f).split('\t').map(Number);
      lines += (added || 0) + (removed || 0);
    }
  }
  return { files, lines };
}

/** A throwaway copy for grading, so graders never touch the agent's repo. */
export function copyRepo(ws) {
  const dir = mkdtempSync(join(tmpdir(), 'keelson-grade-'));
  cpSync(ws.repo, dir, { recursive: true, filter: (p) => !/(^|\/)(node_modules|\.git)$/.test(p) });
  linkModules(ws.repo, dir);
  return dir;
}

/** Puts the original version of some folders back into a graded copy. */
export function restore(ws, dir, folders) {
  for (const folder of folders) {
    rmSync(join(dir, folder), { recursive: true, force: true });
    for (const f of git(ws.repo, 'ls-tree', '-z', '-r', '--name-only', ws.base, '--', folder).split('\0').filter(Boolean)) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), execFileSync('git', ['show', `${ws.base}:${f}`], { cwd: ws.repo }));
    }
  }
}

/** Runs node's test runner and returns { ok, tests: Map(name → passed), output }. */
export function runTests(cwd, files, { timeoutMs = 90_000 } = {}) {
  const found = files.flatMap((f) => {
    if (!f.includes('*')) return existsSync(join(cwd, f)) ? [f] : [];
    const [folder, pattern] = [dirname(f), f.split('*')[1]];
    return existsSync(join(cwd, folder)) ? readdirSync(join(cwd, folder)).filter((n) => n.endsWith(pattern)).map((n) => `${folder}/${n}`) : [];
  });
  if (!found.length) return { ok: false, tests: new Map(), output: 'no test files' };
  const env = { ...testEnv(), NODE_NO_WARNINGS: '1' }; // the agent wrote some of this code, so your shell's tokens stay out. It can still read your home folder
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...found], { cwd, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', env });
  const tests = new Map();
  for (const m of run.stdout.matchAll(/^\s*(not )?ok \d+ - (.*?)(?: # .*)?$/gm)) tests.set(m[2].replaceAll('\\#', '#'), !m[1]);
  return { ok: run.status === 0 && tests.size > 0, tests, output: (run.stdout + run.stderr).slice(-6000) };
}
