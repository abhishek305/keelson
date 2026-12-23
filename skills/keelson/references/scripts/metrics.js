#!/usr/bin/env node
'use strict';
// Keelson efficiency metrics (playbooks/efficiency.md §4–5). Zero dependencies, Node >= 18.
// Reads the run ledgers in docs/agent/*/run-log.md, the team rules in .keelson/memory/project/efficiency.md
// and (if present) captured sub-agent usage in .keelson/metrics/usage.jsonl, then prints per-kind stats,
// whether each kind has enough new slices for a retro, trial verdicts, and candidate changes.
// It only reads files. Proposals still go to the engineer; nothing is applied automatically.
//
// Usage: node references/scripts/metrics.js [--root <repo>] [--exclude <task>/<slice>,...] [--all] [--json]
//   --all      ignore the per-kind "since" dates in efficiency.md (count every ledger row)
//   --exclude  slices left out of the stats (spec or ACs changed mid-run); they are listed in the output

const fs = require('node:fs');
const path = require('node:path');

const MIN_SLICES = 3;

// ---------- parsing helpers ----------
const norm = (s) => String(s || '').toLowerCase().replace(/[`*_]/g, '').trim();

function splitRow(line) {
  const t = line.trim();
  if (!t.startsWith('|')) return null;
  return t.replace(/\\\|/g, '\u0000').replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.replace(/\u0000/g, '|').trim());
}

/** All markdown tables in a text: [{ header: [...], rows: [[...]] }] */
function tables(text) {
  const out = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const cells = splitRow(line);
    if (!cells) { cur = null; continue; }
    if (!cur) { cur = { header: cells, rows: [] }; out.push(cur); continue; }
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue; // separator
    cur.rows.push(cells);
  }
  return out;
}

function columnIndex(header, patterns) {
  const h = header.map(norm);
  const idx = {};
  for (const [key, re] of Object.entries(patterns)) idx[key] = h.findIndex((c) => re.test(c));
  return idx;
}

/** "41k" → 41000, "1.2M" → 1200000, "35,460" → 35460, "n/r" → null */
function qty(s) {
  const m = String(s || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kKmM])?\b/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const mult = { k: 1e3, K: 1e3, m: 1e6, M: 1e6 }[m[2]] || 1;
  return Math.round(n * mult);
}

/** "6m", "5m 30s", "45s", "5654ms", "1h 2m", "1.5m" → minutes; bare numbers → null */
function minutes(s) {
  const text = String(s || '');
  let total = 0, found = false;
  const re = /(\d+(?:\.\d+)?)\s*(ms|h|m|s)\b/g;
  let m;
  while ((m = re.exec(text))) {
    found = true;
    const n = parseFloat(m[1]);
    total += { ms: n / 60000, s: n / 60, m: n, h: n * 60 }[m[2]];
  }
  return found ? total : null;
}

const dateOf = (s) => (String(s || '').match(/\d{4}-\d{2}-\d{2}/g) || []).sort().pop() || null;

function median(xs) {
  const v = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

const fmtQty = (n) => (n == null ? 'n/r' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
const fmtMin = (n) => (n == null ? 'n/r' : n < 1 ? `${Math.round(n * 60)}s` : `${Math.round(n * 10) / 10}m`);

// ---------- ledger ----------
const LEDGER_COLS = {
  date: /^date/, slice: /^(slice|task)/, kind: /^kind/, tier: /^tier/, attempt: /^attempt/,
  first: /^first ?pass/, gap: /^gap/, stop: /^stop/, tests: /^tests/, tokens: /^tokens/,
  time: /^time$/, verdict: /^(verdict|result)/, line: /^line/, release: /^release/,
};

function readLedgers(root) {
  const base = path.join(root, 'docs', 'agent');
  const rows = [];
  let files = 0;
  if (!fs.existsSync(base)) return { rows, files };
  for (const task of fs.readdirSync(base).sort()) {
    const f = path.join(base, task, 'run-log.md');
    if (!fs.existsSync(f)) continue;
    files++;
    for (const t of tables(fs.readFileSync(f, 'utf8'))) {
      const c = columnIndex(t.header, LEDGER_COLS);
      if (c.kind < 0 || c.first < 0 || c.slice < 0) continue; // not a ledger table
      for (const r of t.rows) {
        const get = (k) => (c[k] >= 0 ? r[c[k]] || '' : '');
        const tok = get('tokens').replace(/n\/r/gi, 'NR').split('/');
        const tokens = tok.length > 1 ? qty(tok[0]) : /call/i.test(tok[0]) ? null : qty(tok[0]);
        const calls = tok.length > 1 ? qty(tok[1]) : /call/i.test(tok[0]) ? qty(tok[0]) : null;
        const testsCell = get('tests');
        rows.push({
          task, slice: norm(get('slice')).toUpperCase() || '?', date: dateOf(get('date')),
          kind: norm(get('kind')).split(/[\s(]/)[0] || '?', tier: norm(get('tier')).replace(/\s*\(.*\)\s*/, '').replace(/\s*·\s*/g, ' · ').replace(/\s+/g, ' ').trim() || '?',
          tierCell: get('tier'), attempt: qty(get('attempt')) || 1, first: norm(get('first')),
          gap: norm(get('gap')).split(/[\s/,(]/)[0] || '', stop: get('stop'),
          testMin: minutes(testsCell.split('·').pop()), tokens, calls, min: minutes(get('time')),
          verdict: get('verdict'), lines: lineNames(get('line')), release: releaseOf(get('release')),
        });
      }
    }
  }
  return { rows, files };
}

/** "bugfix + migration" → ['bugfix', 'migration']; empty, n/r or n/a → [] */
function lineNames(s) {
  const text = norm(s).replace(/\([^)]*\)/g, ' ').trim();
  if (/^(n\s*\/\s*[ar]|none|not recorded|[-–—]*)$/.test(text)) return [];
  const names = text.split(/[+,/&→]|->|\band\b/).map((x) => x.replace(/\bline\b/, '').trim().replace(/^bug[ -]fix$/, 'bugfix'));
  return [...new Set(names.filter((x) => /^[a-z][a-z -]{1,29}$/.test(x)))];
}

/** Release cell → { verdict: healthy | unhealthy | unknown | unreadable, id } or null (not deployed or not checked yet).
 *  Several releases in one task carry an ID: "healthy (r2)". */
function releaseOf(s) {
  const t = norm(s).replace(/’/g, "'");
  if (!t || /^([-–—]+\s*\(|not (yet )?(live|deployed|checked))/.test(t) || /^(n\s*\/\s*[ar]|[-–—]+|not deployed|not checked( yet)?|pending|watching)$/.test(t)) return null;
  const id = (t.match(/\((r?\d[\w.]*)\)/) || [])[1] || ''; // only ID-like text; other notes in brackets are ignored
  if (/\bunhealthy\b|\bnot healthy\b|(^|[^t] )rolled back\b/.test(t)) return { verdict: 'unhealthy', id };
  if (/\bunknown\b|can'?t tell/.test(t)) return { verdict: 'unknown', id };
  if (/^[^a-z]*healthy\b/.test(t)) return { verdict: 'healthy', id };
  return { verdict: 'unreadable', id };
}

const FAIL_RE = /\b(reject(ed)?|revise|fail(ed)?|blocked)\b/i;

/** Group attempt rows into slices. */
function toSlices(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = `${r.task}/${r.slice}`;
    if (!map.has(key)) map.set(key, { key, task: r.task, slice: r.slice, rows: [] });
    map.get(key).rows.push(r);
  }
  const sum = (xs) => (xs.some((x) => x == null) || !xs.length ? null : xs.reduce((a, b) => a + b, 0));
  return [...map.values()].map((s) => {
    const rs = s.rows.sort((a, b) => a.attempt - b.attempt);
    const last = rs[rs.length - 1];
    const firsts = rs.map((r) => r.first).filter((v) => v === 'yes' || v === 'no');
    const firstPass = !firsts.length ? null : firsts[0] === 'yes' && !firsts.includes('no');
    const failed = rs.filter((r) => FAIL_RE.test(r.verdict) || (r.first === 'no' && !/^\s*(accept|pass|done)/i.test(r.verdict)));
    const dates = rs.map((r) => r.date).filter(Boolean).sort();
    return {
      key: s.key, task: s.task, slice: s.slice, kind: rs[0].kind, tier: last.tier, tierCell: last.tierCell,
      date: dates.pop() || null, attempts: rs.length, firstPass,
      accepted: /^\s*(accept|pass|done)/i.test(last.verdict),
      excludedInLog: rs.some((r) => /excluded/i.test(r.verdict)),
      gaps: failed.map((r) => r.gap || 'unrecorded'),
      reasons: failed.map((r) => (r.verdict.split(':').slice(1).join(':') || '').trim().toLowerCase()).filter(Boolean),
      blocked: rs.some((r) => /blocked/i.test(r.stop) || /blocked/i.test(r.verdict)),
      tokens: sum(rs.map((r) => r.tokens)), calls: sum(rs.map((r) => r.calls)), min: sum(rs.map((r) => r.min)),
      testMin: sum(rs.map((r) => r.testMin)),
      lines: [...new Set(rs.flatMap((r) => r.lines))], releases: rs.map((r) => r.release).filter(Boolean),
    };
  });
}

// ---------- team efficiency rules ----------
const RULE_COLS = {
  id: /^id$/, kind: /^kind/, change: /^change/, measure: /^measure/, baseline: /^baseline/,
  result: /^(trial )?result/, status: /^status/, since: /^since/, source: /^source/,
};

function readRules(root) {
  const f = path.join(root, '.keelson', 'memory', 'project', 'efficiency.md');
  if (!fs.existsSync(f)) return [];
  const out = [];
  for (const t of tables(fs.readFileSync(f, 'utf8'))) {
    const c = columnIndex(t.header, RULE_COLS);
    if (c.id < 0 || c.kind < 0 || c.status < 0) continue;
    for (const r of t.rows) {
      const get = (k) => (c[k] >= 0 ? r[c[k]] || '' : '');
      if (!norm(get('id'))) continue;
      out.push({
        id: norm(get('id')).toUpperCase(), kind: norm(get('kind')), change: get('change'), measure: norm(get('measure')).replace(/\s+/g, '_'),
        baseline: get('baseline'), status: norm(get('status')).split(/\s/)[0],
        since: dateOf(get('since')) || dateOf(get('source')),
      });
    }
  }
  return out;
}

const MEASURES = {
  attempts: (s) => s.attempts, tool_calls: (s) => s.calls, calls: (s) => s.calls, tokens: (s) => s.tokens, time: (s) => s.min,
};

function parseBaseline(text, measure) {
  const fp = String(text).match(/(?:fp|first[- ]?pass)\s*(\d+)\s*\/\s*(\d+)/i);
  const key = new RegExp(`^\\s*${measure.replace('_', '[ _]?')}\\s*[:=]?\\s*(.+)$`, 'i');
  let value = null;
  for (const part of String(text).split(/[·;]/)) {
    const m = part.match(key);
    if (!m) continue;
    value = measure === 'time' ? minutes(m[1]) : measure === 'attempts' ? parseFloat(m[1]) : qty(m[1]);
    break;
  }
  return { fp: fp ? [Number(fp[1]), Number(fp[2])] : null, value };
}

function evaluateTrial(rule, slices) {
  const measureFn = MEASURES[rule.measure];
  const base = parseBaseline(rule.baseline, rule.measure);
  const candidates = slices
    .filter((s) => s.kind === rule.kind && s.date && s.date > rule.since)
    .filter((s) => !s.tierCell || !/\bE-\d+/i.test(s.tierCell) || new RegExp(`\\b${rule.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(s.tierCell))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const idRe = new RegExp(`\\b${rule.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const tagged = candidates.filter((s) => idRe.test(s.tierCell || ''));
  const trial = (tagged.length ? tagged : candidates).slice(0, MIN_SLICES); // tagged slices win when any are tagged
  const head = `${rule.id} ${rule.kind} (measure ${rule.measure || '?'}; baseline ${rule.baseline || '?'})`;
  if (!rule.since) return { id: rule.id, verdict: 'invalid', text: `${head}: Since must be a YYYY-MM-DD date (the last baseline ledger date)` };
  if (!measureFn) return { id: rule.id, verdict: 'invalid', text: `${head}: no valid measure (attempts, tool_calls, tokens or time) in the rule row` };
  if (!base.fp || base.value == null) return { id: rule.id, verdict: 'invalid', text: `${head}: baseline must give "fp a/b" and "${rule.measure} <value>"` };
  if (trial.length < MIN_SLICES) return { id: rule.id, verdict: 'trial', text: `${head}: ${trial.length}/${MIN_SLICES} trial slices so far, keep measuring` };
  const fpYes = trial.filter((s) => s.firstPass === true).length;
  const allAccepted = trial.every((s) => s.accepted);
  const vals = trial.map(measureFn);
  const med = vals.some((v) => v == null) ? null : median(vals);
  const down = /^down\b/.test(norm(rule.change));
  const reasons = [];
  if (!allAccepted) reasons.push('not all 3 trial slices passed');
  if (fpYes / MIN_SLICES < base.fp[0] / base.fp[1]) reasons.push(`first pass ${fpYes}/3 < baseline ${base.fp[0]}/${base.fp[1]}`);
  if (down && fpYes < MIN_SLICES) reasons.push(`moving down a tier needs 3/3 first pass (got ${fpYes}/3)`);
  if (med == null) reasons.push(`${rule.measure} not recorded (n/r) in ${vals.filter((v) => v == null).length} trial slice(s), can't compare`);
  else if (!(med < base.value)) reasons.push(`median ${rule.measure} ${round(med)} is not below baseline ${round(base.value)}`);
  const verdict = reasons.length ? 'reverted' : 'kept';
  const why = reasons.length ? reasons.join('; ') : `all passed, first pass ${fpYes}/3, median ${rule.measure} ${round(med)} < ${round(base.value)}`;
  return { id: rule.id, verdict, slices: trial.map((s) => s.key), text: `${head}: ${trial.map((s) => s.key).join(', ')} → propose ${verdict.toUpperCase()} (${why})` };
}

const round = (n) => Math.round(n * 100) / 100;

// ---------- main ----------
function analyse(root, opts = {}) {
  const { rows, files } = readLedgers(root);
  const rules = readRules(root);
  const excludeSet = new Set((opts.exclude || []).map((x) => x.toLowerCase()));
  const all = toSlices(rows);
  const excluded = all.filter((s) => s.excludedInLog || excludeSet.has(s.key.toLowerCase()));
  const slices = all.filter((s) => !excluded.includes(s));

  // per-kind cut-off: latest "since" date among that kind's rules
  const since = {};
  for (const r of rules) if (r.since && (!since[r.kind] || r.since > since[r.kind])) since[r.kind] = r.since;
  const inWindow = (s) => opts.all || !since[s.kind] || (s.date && s.date > since[s.kind]);
  const windowed = slices.filter(inWindow);
  const undated = slices.filter((s) => !s.date).length;

  const groups = new Map();
  for (const s of windowed) {
    const k = `${s.kind} · ${s.tier}`;
    if (!groups.has(k)) groups.set(k, { kind: s.kind, tier: s.tier, slices: [] });
    groups.get(k).slices.push(s);
  }
  const kindCount = {};
  for (const s of windowed) kindCount[s.kind] = (kindCount[s.kind] || 0) + 1;

  const stats = [...groups.values()].map((g) => {
    const ss = g.slices;
    const known = ss.filter((s) => s.firstPass !== null);
    const sumMin = ss.reduce((a, s) => a + (s.min || 0), 0);
    const sumTest = ss.reduce((a, s) => a + (s.testMin || 0), 0);
    const reasons = {};
    for (const s of ss) for (const r of s.reasons) reasons[r] = (reasons[r] || 0) + 1;
    const topReason = Object.entries(reasons).sort((a, b) => b[1] - a[1])[0] || null;
    return {
      kind: g.kind, tier: g.tier, n: ss.length,
      firstPass: [known.filter((s) => s.firstPass).length, known.length],
      attempts: round(ss.reduce((a, s) => a + s.attempts, 0) / ss.length),
      medTokens: median(ss.map((s) => s.tokens)), medCalls: median(ss.map((s) => s.calls)), medMin: median(ss.map((s) => s.min)),
      testShare: sumMin && ss.every((s) => s.testMin != null && s.min != null) ? sumTest / sumMin : null,
      modelGapSlices: ss.filter((s) => s.gaps.includes('model')).length,
      specGapSlices: ss.filter((s) => s.gaps.some((x) => x === 'spec' || x === 'context')).length,
      unrecordedGapSlices: ss.filter((s) => s.gaps.includes('unrecorded')).length,
      blocked: ss.filter((s) => s.blocked).length,
      eligible: kindCount[g.kind] >= MIN_SLICES,
      topReason,
    };
  }).sort((a, b) => b.n - a.n || a.kind.localeCompare(b.kind));

  // Per line of work (playbooks/factory.md §5). Pass rates leave out excluded slices; releases count every slice,
  // so a bad release is never hidden. One release = task + release ID, with the worst verdict any of its slices recorded.
  const NO_LINE = '(no line)';
  const lineMap = new Map();
  const lineRow = (l) => { if (!lineMap.has(l)) lineMap.set(l, { slices: [], releases: {} }); return lineMap.get(l); };
  const rank = { healthy: 1, unknown: 2, unreadable: 2, unhealthy: 3 };
  const unreadable = [];
  for (const s of all) {
    for (const l of s.lines) if (!excluded.includes(s)) lineRow(l).slices.push(s);
    for (const r of s.releases) {
      if (r.verdict === 'unreadable') unreadable.push(s.key);
      for (const l of s.lines.length ? s.lines : [NO_LINE]) {
        const rel = lineRow(l).releases;
        const key = `${s.task}#${r.id}`;
        if (!rel[key] || rank[r.verdict] > rank[rel[key]]) rel[key] = r.verdict;
      }
    }
  }
  const lines = [...lineMap.entries()].map(([line, { slices: ss, releases }]) => {
    const known = ss.filter((s) => s.firstPass !== null);
    const rel = Object.values(releases);
    const count = (...v) => rel.filter((r) => v.includes(r)).length;
    return {
      line, n: ss.length, firstPass: [known.filter((s) => s.firstPass).length, known.length],
      attempts: ss.length ? round(ss.reduce((a, s) => a + s.attempts, 0) / ss.length) : null, medTokens: median(ss.map((s) => s.tokens)),
      releases: { healthy: count('healthy'), unhealthy: count('unhealthy'), unknown: count('unknown', 'unreadable') },
    };
  }).sort((a, b) => b.n - a.n || a.line.localeCompare(b.line));

  const trials = rules.filter((r) => r.status === 'trial').map((r) => evaluateTrial(r, slices));

  const candidates = [];
  for (const s of stats) {
    if (!s.eligible || s.kind === '?') continue;
    const label = `${s.kind} · ${s.tier}`;
    if (s.specGapSlices >= 2) candidates.push(`spec template: ${label} failed on spec/context gaps in ${s.specGapSlices} of ${s.n} slices${s.topReason ? ` (most common: "${s.topReason[0]}" ×${s.topReason[1]})` : ''}; add the missing field to the slice spec`);
    if (s.modelGapSlices >= 2) candidates.push(`up: ${label} had model-gap failures in ${s.modelGapSlices} of ${s.n} slices; trial higher effort or the planner tier`);
    if (s.testShare != null && s.testShare > 0.5) candidates.push(`harness: tests are ${Math.round(s.testShare * 100)}% of ${label} slice time; find the slow tests (never run fewer than the slice minimum)`);
    if (s.firstPass[1] >= MIN_SLICES && s.firstPass[0] === s.firstPass[1] && /planner|high/.test(s.tier)) candidates.push(`down: ${label} passed first time ${s.firstPass[0]}/${s.firstPass[1]}; trial a cheaper tier or effort`);
    if (s.unrecordedGapSlices >= 2) candidates.push(`ledger: ${label} has ${s.unrecordedGapSlices} failed slices with no gap recorded; record gaps so failures can be classified`);
  }

  // captured sub-agent usage (Claude Code hook), for cost visibility
  let usage = null;
  const uf = path.join(root, '.keelson', 'metrics', 'usage.jsonl');
  if (fs.existsSync(uf)) {
    const lines = fs.readFileSync(uf, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const byType = {};
    for (const u of lines) {
      const t = u.agent_type || 'unknown';
      byType[t] = byType[t] || { runs: 0, tokens: 0, calls: 0, ms: 0 };
      byType[t].runs++; byType[t].tokens += (u.tokens_in || 0) + (u.tokens_out || 0); byType[t].calls += u.tool_calls || 0; byType[t].ms += u.duration_ms || 0;
    }
    usage = { runs: lines.length, byType };
  }

  return { files, rows: rows.length, slices: all.length, excluded: excluded.map((s) => s.key), undated, since, stats, lines, unreadableReleases: [...new Set(unreadable)], trials, candidates, usage, minSlices: MIN_SLICES };
}

function render(a) {
  const out = [];
  const sinceTxt = Object.keys(a.since).length ? `counting after: ${Object.entries(a.since).map(([k, d]) => `${k} ${d}`).join(', ')}` : 'counting all rows';
  out.push(`Efficiency metrics · ${a.files} run log(s) · ${a.rows} ledger rows · ${a.slices} slices · ${sinceTxt}`);
  if (!a.stats.length) out.push('No ledger rows in the window.');
  else {
    out.push('kind · tier | n | first pass | attempts/slice | median tokens/calls/time | test share | model-gap | spec-gap | blocked | retro');
    for (const s of a.stats) {
      out.push(`${s.kind} · ${s.tier} | ${s.n} | ${s.firstPass[0]}/${s.firstPass[1]} | ${s.attempts} | ${fmtQty(s.medTokens)}/${fmtQty(s.medCalls)}/${fmtMin(s.medMin)} | ${s.testShare == null ? 'n/r' : Math.round(s.testShare * 100) + '%'} | ${s.modelGapSlices} | ${s.specGapSlices} | ${s.blocked} | ${s.eligible ? 'yes' : `no (needs ${a.minSlices})`}`);
    }
  }
  if (a.lines.length) {
    out.push('line (all dates) | slices | first pass | attempts/slice | median tokens | releases: failed / checked | health unknown');
    for (const l of a.lines) {
      const checked = l.releases.healthy + l.releases.unhealthy;
      out.push(`${l.line} | ${l.n} | ${l.firstPass[0]}/${l.firstPass[1]} | ${l.attempts ?? 'n/r'} | ${fmtQty(l.medTokens)} | ${checked ? `${l.releases.unhealthy}/${checked}` : 'n/r'} | ${l.releases.unknown}`);
    }
  } else if (a.slices) out.push('Lines: n/r (no Line column filled in).');
  if (a.unreadableReleases.length) out.push(`Release cell not understood (counted as unknown): ${a.unreadableReleases.join(', ')}. Use healthy, unhealthy, unknown or —.`);
  if (!a.stats.some((s) => s.eligible)) out.push(`No retro: no kind has ${a.minSlices}+ new slices.`);
  for (const t of a.trials) out.push(`Trial ${t.text}`);
  if (a.candidates.length) {
    out.push('Candidates (pick at most one; spec fixes before tier changes; the engineer approves):');
    for (const c of a.candidates) out.push(`- ${c}`);
  } else if (a.stats.some((s) => s.eligible)) out.push('Candidates: none. No change: no pattern in the data.');
  if (a.usage) {
    const parts = Object.entries(a.usage.byType).map(([t, u]) => `${t} ${u.runs} runs ${fmtQty(u.tokens)} tok ${u.calls} calls ${fmtMin(u.ms / 60000)}`);
    out.push(`Captured sub-agent usage (.keelson/metrics/usage.jsonl): ${parts.join('; ')}`);
  }
  out.push(`Excluded: ${a.excluded.length ? a.excluded.join(', ') : 'none'} · undated slices: ${a.undated}${a.undated ? ' (add the Date column)' : ''}`);
  return out.join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const root = path.resolve(val('--root') || process.cwd());
  const a = analyse(root, { all: args.includes('--all'), exclude: (val('--exclude') || '').split(',').map((s) => s.trim()).filter(Boolean) });
  process.stdout.write((args.includes('--json') ? JSON.stringify(a, null, 2) : render(a)) + '\n');
}

module.exports = { analyse, render, parseBaseline, minutes, qty, tables, releaseOf };
