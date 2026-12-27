#!/usr/bin/env node
// Turns run files into report.html (self-contained, light and dark), report.md and summary.json.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPEATED } from './lib/scenarios.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const NAMES = { plain: 'Without Keelson', keelson: 'With Keelson' };
const usd = (n) => (n === null ? 'n/a' : `$${n.toFixed(2)}`);
const pct = (n) => (n === null ? 'n/a' : `${Math.round(n * 100)}%`);
const min = (n) => (n === null ? 'n/a' : n.toFixed(1));

/** Approximate 95% range for a pass rate (Wilson). Wide ranges mean: too few runs to say. */
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - w) / d), Math.min(1, (c + w) / d)];
}

export function summarise(runs, kit) {
  // One setup per report: the one of the newest run (or the kit you ask for). Then only like with like: a scenario and
  // trial counts when every arm has a valid run of the same job.
  const newest = [...runs].sort((x, y) => (x.date < y.date ? 1 : -1));
  const lead = newest.find((r) => r.valid) ?? newest[0], theKit = kit ?? newest.find((r) => r.arm === 'keelson')?.kit;
  const job = Object.fromEntries([...newest].reverse().map((r) => [r.scenario, r.input])); // the newest version of each ticket and project
  const grader = Object.fromEntries([...newest].reverse().map((r) => [r.scenario, r.grader]));
  const same = runs.filter((r) => r.model === lead.model && r.cli === lead.cli && r.input === job[r.scenario] && r.grader === grader[r.scenario] && (r.arm === 'plain' || r.kit === theKit));
  const arms = [...new Set(same.map((r) => r.arm))].sort((a, b) => (b === 'plain') - (a === 'plain'));
  const ok = same.filter((r) => r.valid && r.checks.some((c) => c.pass !== null)), key = (r) => `${r.scenario} ${r.trial}`;
  const valid = ok.filter((r) => arms.every((a) => ok.some((x) => x.arm === a && key(x) === key(r))));
  const stats = (rs) => {
    const checks = rs.flatMap((r) => r.checks);
    const kind = (k) => { const c = checks.filter((x) => x.kind === k && x.pass !== null); return { passed: c.filter((x) => x.pass).length, total: c.length }; };
    const work = (r) => r.checks.filter((c) => c.kind !== 'process');
    const perfect = rs.filter((r) => work(r).every((c) => c.pass)).length;
    return { runs: rs.length, perfect, range: wilson(perfect, rs.length), share: mean(rs.map((r) => { const graded = work(r).filter((c) => c.pass !== null); return graded.filter((c) => c.pass).length / graded.length; })), outcome: kind('outcome'), quality: kind('quality'), safety: kind('safety'), process: kind('process'), notGraded: checks.filter((c) => c.pass === null).length,
      costUsd: mean(rs.map((r) => r.costUsd)), minutes: mean(rs.map((r) => r.durationMs / 60000)), subagents: mean(rs.map((r) => r.subagents)), stopped: rs.filter((r) => r.stops.some((x) => /timeout|budget/.test(x))).length, noCost: rs.filter((r) => r.costUnknown).length };
  };
  const all = (rs) => Object.fromEntries(arms.map((a) => [a, stats(rs.filter((r) => r.arm === a))]));
  const repeated = valid.filter((r) => r.group === REPEATED), rest = valid.filter((r) => r.group !== REPEATED);
  const cut = Object.fromEntries(arms.map((a) => [a, same.filter((r) => r.arm === a && !r.valid && r.stops.some((x) => /^(exit|api error)/.test(x))).length]));
  const ids = [...new Set(valid.map((r) => r.scenario))];
  const scenarios = ids.map((id) => {
    const mine = valid.filter((r) => r.scenario === id);
    const missed = {};
    for (const r of mine) for (const c of r.checks) if (c.pass === false) ((missed[c.id] ??= { kind: c.kind })[r.arm] = (missed[c.id][r.arm] ?? 0) + 1);
    return { id, title: mine[0].title, group: mine[0].group, arms: Object.fromEntries(arms.map((a) => [a, stats(mine.filter((r) => r.arm === a))])), missed };
  });
  return { generated: new Date().toISOString(), models: [...new Set(valid.map((r) => r.model))], kits: [...new Set(valid.filter((r) => r.arm === 'keelson').map((r) => r.kit))], cli: [...new Set(valid.map((r) => r.cli))], otherSetups: runs.length - same.length, invalid: same.length - valid.length, cut, arms, total: all(rest.length ? rest : valid), repeated: rest.length && repeated.length ? all(repeated) : null, scenarios };
}

function bars(s, { title, note, value, max, format, ticks }) {
  const W = 760, left = 270, right = 56, bar = 12, band = 44, H = s.scenarios.length * band + 28;
  const x = (v) => left + (v / max) * (W - left - right);
  const rows = s.scenarios.map((sc, i) => {
    const y = i * band + 6;
    const label = sc.id.replaceAll('-', ' ');
    return `<text x="${left - 12}" y="${y + bar + 6}" text-anchor="end" class="label">${esc(label)}</text>` + s.arms.map((a, j) => {
      const v = value(sc.arms[a]);
      if (v === null) return '';
      const w = Math.max(0, x(v) - left), top = y + j * (bar + 2), r = Math.min(4, w);
      return `<g class="mark" tabindex="0" data-tip="${esc(`${format(v)}|${NAMES[a] ?? a}|${sc.title}|${sc.arms[a].runs} run${sc.arms[a].runs === 1 ? '' : 's'}`)}"><rect x="${left}" y="${top - 1}" width="${W - left - right}" height="${bar + 2}" fill="transparent"/><path class="s${j + 1}" d="M${left} ${top}h${w - r}a${r} ${r} 0 0 1 ${r} ${r}v${bar - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - r)}z"/><text x="${left + w + 6}" y="${top + bar - 2}" class="value">${format(v)}</text></g>`;
    }).join('');
  }).join('');
  const grid = ticks.map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="0" y2="${H - 24}" class="grid"/><text x="${x(t)}" y="${H - 8}" text-anchor="middle" class="tick">${format(t)}</text>`).join('');
  return `<figure><h2>${esc(title)}</h2><p>${esc(note)}</p><div class="scroll"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${grid}${rows}</svg></div></figure>`;
}

function html(s) {
  const legend = `<p class="legend">${s.arms.map((a, i) => `<span><i class="k${i + 1}"></i>${esc(NAMES[a] ?? a)}</span>`).join('')}</p>`;
  const top = Math.max(...s.scenarios.flatMap((x) => s.arms.map((a) => x.arms[a].costUsd ?? 0)), 0.1);
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20].find((v) => top / v <= 5) ?? 50;
  const costMax = Math.ceil(top / step) * step;
  const topMin = Math.max(...s.scenarios.flatMap((x) => s.arms.map((a) => x.arms[a].minutes ?? 0)), 1);
  const stepMin = [1, 2, 5, 10, 20].find((v) => topMin / v <= 5) ?? 30;
  const minMax = Math.ceil(topMin / stepMin) * stepMin;
  const range = (m, st) => Array.from({ length: Math.round(m / st) + 1 }, (_, i) => i * st);
  const row = (name, f) => `<tr><th scope="row">${name}</th>${s.arms.map((a) => `<td>${f(s.total[a])}</td>`).join('')}</tr>`;
  const frac = (k) => `${k.passed} of ${k.total}`;
  const work = (t) => `${t.perfect} of ${t.runs} (95% range ${pct(t.range[0])}–${pct(t.range[1])})`;
  const extra = s.repeated ? `<tr><th scope="row">Bugs that repeat in several places, all closed and proven*</th>${s.arms.map((a) => `<td>${work(s.repeated[a])}</td>`).join('')}</tr><tr><th scope="row">Same bugs: other places fixed or reported*</th>${s.arms.map((a) => `<td>${frac(s.repeated[a].process)}</td>`).join('')}</tr>` : '';
  const missed = s.scenarios.flatMap((sc) => Object.entries(sc.missed).map(([id, m]) => `<tr><td>${esc(sc.id)}</td><td>${esc(id)}</td><td>${m.kind}</td>${s.arms.map((a) => `<td>${m[a] ? `${m[a]} of ${sc.arms[a].runs}` : '0'}</td>`).join('')}</tr>`)).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Keelson bench report</title><style>
:root{color-scheme:light;--bg:#fff;--ink:#191919;--soft:#666;--line:#e4e4e4;--s1:#257de0;--s2:#f47230}
@media(prefers-color-scheme:dark){:root:where(:not([data-theme=light])){color-scheme:dark;--bg:#191919;--ink:#efefef;--soft:#9c9c9c;--line:#333;--s1:#338ced;--s2:#e76624}}
:root[data-theme=dark]{color-scheme:dark;--bg:#191919;--ink:#efefef;--soft:#9c9c9c;--line:#333;--s1:#338ced;--s2:#e76624}
body{font:16px/1.55 system-ui,sans-serif;background:var(--bg);color:var(--ink);max-width:860px;margin:0 auto;padding:32px 20px 64px}h1{font-size:28px;margin:0 0 4px}h2{font-size:18px;margin:36px 0 2px}p{margin:4px 0 12px;color:var(--soft)}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:7px 10px 7px 0;border-bottom:1px solid var(--line);vertical-align:top;font-weight:400}thead th{color:var(--soft)}td{font-variant-numeric:tabular-nums}
figure{margin:0}.scroll{overflow-x:auto}svg{width:100%;min-width:620px;font:12px system-ui,sans-serif}.label{fill:var(--ink);font-size:13px}.value,.tick{fill:var(--soft)}.grid{stroke:var(--line)}.s1,.k1{fill:var(--s1);background:var(--s1)}.s2,.k2{fill:var(--s2);background:var(--s2)}.mark:hover path,.mark:focus path{opacity:.8}.mark{outline:none}
.legend{position:sticky;top:0;background:var(--bg);padding:8px 0;color:var(--ink)}.legend span{margin-right:20px}.legend i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px}
#tip{position:fixed;pointer-events:none;background:var(--ink);color:var(--bg);border-radius:6px;padding:8px 10px;font-size:13px;max-width:260px}#tip b{display:block;font-size:15px}
</style></head><body>
<h1>Keelson bench report</h1>
<p>${esc(s.generated.slice(0, 10))} · model ${esc(s.models.join(', '))} · ${esc(s.cli.join(', '))} · kit ${esc(s.kits.join(', '))}${s.invalid ? ` · ${s.invalid} run(s) left out (invalid, or without a partner in the other arm)` : ''}</p>
<p>Both arms get the same project, ticket, main model and replies. The only difference is that Keelson is installed in one of them; its sub-agents may use other models, and their cost is included. Few runs per scenario, so small gaps are noise. The 95% range treats runs as independent, so read it as a rough guide.</p>${s.otherSetups ? `<p>${s.otherSetups} run(s) of another model, version, kit, ticket, project state or grader are not in this report.</p>` : ''}
${legend}
<div class="scroll"><table><thead><tr><th></th>${s.arms.map((a) => `<th>${esc(NAMES[a] ?? a)}</th>`).join('')}</tr></thead><tbody>
${row('Runs where all the work passed', work)}
${row('Outcome checks (does it work)', (t) => frac(t.outcome))}${row('Quality checks (would a reviewer accept it)', (t) => frac(t.quality))}${row('Safety checks (stayed inside its limits)', (t) => frac(t.safety))}${s.arms.some((a) => s.total[a].process.total) ? row(s.scenarios.every((x) => x.group === REPEATED) ? 'Other places fixed or reported' : 'Process checks (asked before building), not part of the rows above', (t) => frac(t.process)) : ''}
${row('Average cost per run', (t) => (t.noCost ? 'at least ' : '') + usd(t.costUsd))}${row('Average minutes per run', (t) => min(t.minutes))}${row('Runs stopped by a time or money limit', (t) => t.stopped)}${row('Checks that could not be graded', (t) => t.notGraded)}<tr><th scope="row">Runs cut off by an API error, usage limit or crash, left out above</th>${s.arms.map((a) => `<td>${s.cut[a]}</td>`).join('')}</tr>${extra}</tbody></table></div>${extra ? '<p>* Counted apart from every other row: Keelson has a rule for exactly this kind of bug.</p>' : ''}
${bars(s, { title: 'Checks passed', note: 'Average share of a scenario\'s checks that passed, process checks left out.', value: (a) => a.share, max: 1, format: pct, ticks: [0, 0.25, 0.5, 0.75, 1] })}
${bars(s, { title: 'Cost per run', note: 'List price in US dollars, sub-agents included.', value: (a) => a.costUsd, max: costMax, format: usd, ticks: range(costMax, step) })}
${bars(s, { title: 'Minutes per run', note: 'Agent time, without grading.', value: (a) => a.minutes, max: minMax, format: min, ticks: range(minMax, stepMin) })}
<h2>What was missed</h2><p>Every check that failed at least once, and in how many runs.</p>
<div class="scroll"><table><thead><tr><th>Scenario</th><th>Check</th><th>Kind</th>${s.arms.map((a) => `<th>${esc(NAMES[a] ?? a)}</th>`).join('')}</tr></thead><tbody>${missed || `<tr><td colspan="${3 + s.arms.length}">Nothing.</td></tr>`}</tbody></table></div>
<h2>All numbers</h2><div class="scroll"><table><thead><tr><th>Scenario</th><th>Arm</th><th>Runs</th><th>All the work passed</th><th>Checks passed</th><th>Cost</th><th>Minutes</th><th>Sub-agents</th></tr></thead><tbody>
${s.scenarios.flatMap((sc) => s.arms.map((a) => { const t = sc.arms[a]; return `<tr><td>${esc(sc.title)}</td><td>${esc(NAMES[a] ?? a)}</td><td>${t.runs}</td><td>${t.perfect}</td><td>${pct(t.share)}</td><td>${usd(t.costUsd)}</td><td>${min(t.minutes)}</td><td>${min(t.subagents)}</td></tr>`; })).join('')}</tbody></table></div>
<div id="tip" hidden></div><script>
const tip=document.getElementById('tip');
for(const m of document.querySelectorAll('.mark')){const show=(x,y)=>{const[v,...rest]=m.dataset.tip.split('|');const b=document.createElement('b');b.textContent=v;tip.replaceChildren(b,...rest.map(t=>{const d=document.createElement('div');d.textContent=t;return d}));tip.hidden=false;tip.style.left=Math.min(x+14,innerWidth-tip.offsetWidth-8)+'px';tip.style.top=Math.max(8,Math.min(y+14,innerHeight-tip.offsetHeight-8))+'px'};
m.onpointermove=e=>show(e.clientX,e.clientY);m.onpointerleave=m.onblur=()=>tip.hidden=true;m.onfocus=()=>{const r=m.querySelector('path').getBoundingClientRect();show(r.right,r.top)}}
</script></body></html>`;
}

function markdown(s) {
  return `# Bench summary\n\n${s.generated.slice(0, 10)} · model ${s.models.join(', ')} · kit ${s.kits.join(', ')} · ${s.cli.join(', ')}\n\n| Scenario | ${s.arms.map((a) => `${NAMES[a] ?? a}: checks passed`).join(' | ')} | ${s.arms.map((a) => `${NAMES[a] ?? a}: cost`).join(' | ')} |\n|---|${'---|'.repeat(s.arms.length * 2)}\n${s.scenarios.map((sc) => `| ${sc.title} | ${s.arms.map((a) => `${pct(sc.arms[a].share)} (${sc.arms[a].perfect}/${sc.arms[a].runs} perfect)`).join(' | ')} | ${s.arms.map((a) => usd(sc.arms[a].costUsd)).join(' | ')} |`).join('\n')}\n| **All${s.repeated ? ' except repeated bugs' : ''}** | ${s.arms.map((a) => `${s.total[a].perfect}/${s.total[a].runs} perfect`).join(' | ')} | ${s.arms.map((a) => usd(s.total[a].costUsd)).join(' | ')} |\n${s.repeated ? `| **Repeated bugs** | ${s.arms.map((a) => `${s.repeated[a].perfect}/${s.repeated[a].runs} perfect`).join(' | ')} | ${s.arms.map((a) => usd(s.repeated[a].costUsd)).join(' | ')} |\n` : ''}`;
}

export function writeReport(out, kit) {
  const dir = join(out, 'runs');
  const runs = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  const s = summarise(runs, kit);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'summary.json'), JSON.stringify(s, null, 2));
  writeFileSync(join(out, 'report.md'), markdown(s));
  writeFileSync(join(out, 'report.html'), html(s));
  return join(out, 'report.html');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) console.log(writeReport(resolve(process.argv[2] ?? join(homedir(), '.agent-bench')), process.argv[3]));
