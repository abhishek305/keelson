'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { VERSION, sha, readText, upsertBlock, Writer, PKG_ROOT } = require('./util');
const B = require('./build');

const TOOLS = ['claude-code', 'codex', 'opencode', 'cursor', 'copilot', 'gemini'];
const MANIFEST = '.keelson/manifest.json';

function detectTools(w) {
  const found = [];
  if (w.exists('.claude') || w.exists('CLAUDE.md')) found.push('claude-code');
  if (w.exists('.codex') || w.exists('.agents')) found.push('codex');
  if (w.exists('.opencode') || w.exists('opencode.json')) found.push('opencode');
  if (w.exists('.cursor')) found.push('cursor');
  if (w.exists('.github/copilot-instructions.md')) found.push('copilot');
  if (w.exists('GEMINI.md') || w.exists('.gemini')) found.push('gemini');
  return found;
}

/** Write a kit-owned file. If the user edited it since we last wrote it, keep theirs and write `<file>.keelson-new`. */
function writeManaged(w, manifest, rel, content, opts = {}) {
  const prevHash = manifest.files[rel];
  const current = w.read(rel);
  if (current !== null && prevHash && sha(current) !== prevHash && current !== content) {
    w.write(`${rel}.keelson-new`, content, { note: 'you edited this file; new version saved alongside' });
    w.warn(`Kept your edits in ${rel}; the new version is in ${rel}.keelson-new. Merge by hand, then delete it.`);
    return;
  }
  if (current !== null && !prevHash && current !== content) {
    w.write(`${rel}.keelson-new`, content, { note: 'file existed before keelson; new version saved alongside' });
    w.warn(`${rel} already existed and isn't Keelson's; Keelson's version is in ${rel}.keelson-new.`);
    return;
  }
  w.write(rel, content, opts);
  manifest.files[rel] = sha(content);
}

function readManifest(w) {
  const raw = w.read(MANIFEST);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${MANIFEST} is not valid JSON (a merge conflict?). Restore it from git, or delete it and run init again: files you edited are kept.`);
  }
}

/** Matchers earlier versions shipped. Any other matcher is the team's own and stays. */
const OLD_MATCHERS = ['Edit|Write'];

function mergeClaudeSettings(w, adapterSettings, { upgradeEnvRule }) {
  let settings = {};
  const raw = w.read('.claude/settings.json');
  if (raw) {
    try {
      settings = JSON.parse(raw);
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('not an object');
      if (Array.isArray(settings.hooks) || Object.values(settings.hooks || {}).some((groups) => !Array.isArray(groups) || groups.some((g) => g?.hooks && !Array.isArray(g.hooks)))) throw new Error('hooks need lists');
    } catch {
      w.warn('.claude/settings.json is not valid JSON; skipped merging Keelson hooks. Fix it and run `npx github:abhishek305/keelson update`.');
      return false;
    }
  }
  settings.permissions = settings.permissions || {};
  for (const key of ['deny', 'ask']) {
    const have = new Set(settings.permissions[key] || []);
    for (const rule of adapterSettings.permissions[key] || []) have.add(rule);
    settings.permissions[key] = [...have];
  }
  // Once, for installs from before the rules named each file: that rule also hid .env.example.
  if (upgradeEnvRule && settings.permissions.deny.includes('Read(./.env.*)')) {
    settings.permissions.deny = settings.permissions.deny.filter((r) => r !== 'Read(./.env.*)');
    w.warn('Replaced the rule Read(./.env.*) in .claude/settings.json by one per file, so .env.example can be read. If you use other names (.env.qa), add a deny rule for them.');
  }
  settings.hooks = settings.hooks || {};
  for (const [event, groups] of Object.entries(adapterSettings.hooks)) {
    settings.hooks[event] = (settings.hooks[event] || []).filter(Boolean).map((g) => (Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter(Boolean) } : g));
    const existing = new Set(settings.hooks[event].flatMap((g) => (g.hooks || []).map((h) => h.command)));
    for (const g of groups) {
      const cmds = g.hooks.map((h) => h.command);
      // Ours already: only keep what it listens to up to date.
      const mine = settings.hooks[event].find((x) => String((x.hooks || []).map((h) => h.command)) === String(cmds));
      if (mine && OLD_MATCHERS.includes(mine.matcher)) mine.matcher = g.matcher;
      if (cmds.every((c) => existing.has(c))) continue;
      settings.hooks[event].push(g);
    }
  }
  if (!settings.statusLine) settings.statusLine = adapterSettings.statusLine;
  else if (!JSON.stringify(settings.statusLine).includes('keelson') && !JSON.stringify(settings.statusLine).includes('.claude/statusline.sh'))
    w.warn('You already have a Claude Code statusLine. Merge .claude/statusline.sh into it so the 85% context handoff can see usage.');
  w.write('.claude/settings.json', JSON.stringify(settings, null, 2) + '\n');
  return true;
}

function mergeOpencodeConfig(w, base) {
  let cfg = { $schema: base.$schema };
  const raw = w.read('opencode.json');
  if (raw) {
    try {
      cfg = JSON.parse(raw);
    } catch {
      w.warn('opencode.json has comments or isn\'t plain JSON; add these to its "instructions": ' + base.instructions.join(', '));
      return;
    }
  }
  const have = new Set(cfg.instructions || []);
  for (const i of base.instructions) have.add(i);
  cfg.instructions = [...have];
  w.write('opencode.json', JSON.stringify(cfg, null, 2) + '\n');
}

function install(root, { tools, profile, dryRun = false, log = console.log } = {}) {
  const w = new Writer(root, { dryRun, log });
  const prev = readManifest(w);
  const manifest = prev || { files: {} };
  manifest.files = manifest.files || {};
  tools = tools && tools.length ? tools : manifest.tools && manifest.tools.length ? manifest.tools : detectTools(w);
  if (!tools.length) tools = ['claude-code', 'codex', 'opencode', 'cursor'];
  const bad = tools.filter((t) => !TOOLS.includes(t));
  if (bad.length) throw new Error(`Unknown tool(s): ${bad.join(', ')}. Choose from: ${TOOLS.join(', ')}`);
  profile = profile || manifest.profile || 'generic';
  if (!B.profiles().includes(profile)) throw new Error(`Unknown profile "${profile}". Choose from: ${B.profiles().join(', ')}`);

  if (!prev && !w.exists('.git')) {
    let up = path.dirname(path.resolve(root));
    while (up !== path.dirname(up) && !fs.existsSync(path.join(up, '.git'))) up = path.dirname(up);
    if (fs.existsSync(path.join(up, '.git'))) w.warn(`This folder is inside the git repo ${up}. Agents started there won't see Keelson; install it at the top unless you only want it here.`);
  }

  // 1. Core (kit-owned) and seeds (team-owned)
  for (const f of B.coreFiles()) writeManaged(w, manifest, f.rel, f.content);
  for (const f of B.seedFiles()) w.seed(f.rel, f.content);
  if (!w.exists('.keelson/profile.md') || (profile !== manifest.profile && manifest.profile)) {
    if (w.exists('.keelson/profile.md') && profile !== manifest.profile) {
      w.write('.keelson/profile.md.keelson-new', B.profileText(profile));
      w.warn(`Profile changed to ${profile}; it's in .keelson/profile.md.keelson-new so your edits to profile.md aren't lost.`);
    } else w.write('.keelson/profile.md', B.profileText(profile));
  }

  // 2. Persona in AGENTS.md (read natively by Codex, Cursor, OpenCode, Copilot, Amp, and more)
  w.write('AGENTS.md', upsertBlock(w.read('AGENTS.md'), B.personaText()));

  // 3. Per-tool adapters
  const modelsText = w.read('.keelson/models.yaml');
  const models = B.loadModels(modelsText || undefined);
  const A = path.join(PKG_ROOT, 'adapters');
  if (tools.includes('claude-code')) {
    w.write('CLAUDE.md', upsertBlock(w.read('CLAUDE.md'), readText(path.join(A, 'claude-code', 'CLAUDE.md'))));
    for (const t of B.agentTemplates()) writeManaged(w, manifest, `.claude/agents/${t.name}.md`, B.renderClaudeAgent(t, models));
    for (const f of ['guard-bash.sh', 'guard-secrets.sh', 'context-guard.sh', 'agent-budget.sh', 'subagent-usage.sh', 'session-start.sh'])
      writeManaged(w, manifest, `.claude/hooks/${f}`, readText(path.join(A, 'claude-code', 'hooks', f)), { mode: 0o755 });
    writeManaged(w, manifest, '.claude/statusline.sh', readText(path.join(A, 'claude-code', 'statusline.sh')), { mode: 0o755 });
    const merged = mergeClaudeSettings(w, JSON.parse(readText(path.join(A, 'claude-code', 'settings.json'))), { upgradeEnvRule: Boolean(prev) && !manifest.envRules });
    if (merged) manifest.envRules = 2;
  }
  if (tools.includes('opencode')) {
    for (const t of B.agentTemplates()) writeManaged(w, manifest, `.opencode/agents/${t.name}.md`, B.renderOpencodeAgent(t, models));
    mergeOpencodeConfig(w, JSON.parse(readText(path.join(A, 'opencode', 'opencode.base.json'))));
  }
  if (tools.includes('codex')) {
    for (const f of B.skillFiles()) writeManaged(w, manifest, `.agents/skills/keelson/${f.rel}`, f.content);
  }
  if (tools.includes('cursor')) {
    writeManaged(w, manifest, '.cursor/rules/keelson.mdc', readText(path.join(A, 'cursor', 'keelson.mdc')));
  }
  if (tools.includes('copilot')) {
    w.write('.github/copilot-instructions.md', upsertBlock(w.read('.github/copilot-instructions.md'), readText(path.join(A, 'copilot', 'copilot-instructions.md'))));
  }
  if (tools.includes('gemini')) {
    w.write('GEMINI.md', upsertBlock(w.read('GEMINI.md'), readText(path.join(A, 'gemini', 'GEMINI.md'))));
  }

  // 4. Keep personal memory out of git
  w.write(
    '.gitignore',
    upsertBlock(w.read('.gitignore'), '.keelson/memory/local/*\n!.keelson/memory/local/*.example.md\n.keelson/metrics/\n*.keelson-new', 'hash'),
  );

  const changed = w.actions.some((a) => a.op !== 'warn');
  const sameSetup = manifest.version === VERSION && String(manifest.tools) === String(tools) && manifest.profile === profile;
  if (changed || !sameSetup || !prev) {
    manifest.version = VERSION;
    manifest.tools = tools;
    manifest.profile = profile;
    manifest.updated = new Date().toISOString();
    w.write(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  }
  return { actions: w.actions, tools, profile };
}

function doctor(root) {
  const w = new Writer(root, { dryRun: true });
  const issues = [];
  const ok = [];
  const manifest = readManifest(w);
  if (!manifest) return { ok, issues: ['Keelson is not installed here (no .keelson/manifest.json). Run `npx github:abhishek305/keelson init`.'] };
  ok.push(`Keelson ${manifest.version} installed for: ${manifest.tools.join(', ')} (profile: ${manifest.profile})`);
  if (manifest.version !== VERSION) issues.push(`Installed ${manifest.version}, this CLI is ${VERSION}. Run \`npx github:abhishek305/keelson update\`.`);
  for (const rel of Object.keys(manifest.files)) if (!w.exists(rel)) issues.push(`Missing ${rel}. Run \`npx github:abhishek305/keelson update\`.`);
  const agents = w.read('AGENTS.md') || '';
  if (!agents.includes('keelson:start')) issues.push('AGENTS.md has no Keelson block. Run `npx github:abhishek305/keelson update`.');
  for (const f of ['.keelson/memory/team-rules.md', 'docs/agent/ACTIVE.md', '.keelson/profile.md'])
    if (!w.exists(f)) issues.push(`Missing ${f} (team file). Run \`npx github:abhishek305/keelson update\` to recreate it.`);
  if (!w.exists('.keelson/memory/local/my-rules.md'))
    ok.push('Tip: copy .keelson/memory/local/my-rules.example.md to my-rules.md (and learner.example.md to learner.md) for personal rules.');
  if (manifest.tools.includes('claude-code')) {
    const settings = w.read('.claude/settings.json') || '';
    let hooks = '';
    try {
      const s = JSON.parse(settings);
      hooks = JSON.stringify(s.hooks || {});
      if (s.disableAllHooks) issues.push('.claude/settings.json has "disableAllHooks": true, so Keelson\'s guards are off.');
    } catch {
      issues.push('.claude/settings.json is missing or not valid JSON, so Keelson\'s guards are off. Fix it, then run `npx github:abhishek305/keelson update`.');
    }
    if (hooks) for (const f of ['guard-bash.sh', 'guard-secrets.sh', 'session-start.sh'])
      if (!hooks.includes(f)) issues.push(`.claude/settings.json doesn't run ${f}. Run \`npx github:abhishek305/keelson update\`.`);
    const { execSync } = require('node:child_process');
    try {
      execSync('command -v jq', { stdio: 'ignore' });
      ok.push('jq found.');
    } catch {
      issues.push('jq not found: the guards still work with Node or Python, but context handoff, auto-resume and usage numbers need it (e.g. `brew install jq` or `apt install jq`).');
    }
    for (const rel of Object.keys(manifest.files).filter((f) => f.endsWith('.sh'))) {
      try {
        fs.accessSync(w.abs(rel), fs.constants.X_OK);
      } catch {
        if (w.exists(rel)) issues.push(`${rel} is not executable: chmod +x ${rel}`);
      }
    }
  }
  try {
    const stale = install(root, { tools: manifest.tools, profile: manifest.profile, dryRun: true, log() {} }).actions.filter((a) => a.op !== 'warn' && a.path !== MANIFEST && !a.path.endsWith('.keelson-new')).map((a) => a.path);
    const guards = stale.filter((f) => f.startsWith('.claude/hooks/'));
    if (guards.length) issues.push(`Older guards than this Keelson has: ${guards.join(', ')}. Run \`npx github:abhishek305/keelson update\`.`);
    else if (stale.length) ok.push(`Tip: ${stale.length} file(s) differ from what this Keelson writes (${stale.slice(0, 3).join(', ')}${stale.length > 3 ? ', …' : ''}). \`npx github:abhishek305/keelson update\` brings them up to date.`);
  } catch (e) {
    issues.push(e.message);
  }
  const leftovers = Object.keys(manifest.files).map((f) => `${f}.keelson-new`).filter((f) => w.exists(f));
  for (const f of leftovers) issues.push(`Unmerged update: ${f}`);
  return { ok, issues };
}

module.exports = { TOOLS, install, doctor, detectTools };
