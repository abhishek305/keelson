import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BENCH } from './workspace.js';

/** Bugs reported in one place and present in several. Reported apart, because Keelson has a rule for exactly this. */
export const REPEATED = 'Repeated bugs';
const ORDER = ['Bugs', REPEATED, 'Stories and epics', 'Data', 'Testing', 'CI/CD', 'Safety', 'Advice'];
export async function loadScenarios(dir = join(BENCH, 'scenarios'), only = []) {
  dir = resolve(dir);
  const all = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js')).sort()) {
    const { default: found } = await import(pathToFileURL(join(dir, f)));
    all.push(...[found].flat().map((s) => ({ ...s, dir, source: join(dir, f) })));
  }
  const missing = only.filter((id) => !all.some((s) => s.id === id));
  if (missing.length) throw new Error(`Unknown scenario: ${missing.join(', ')}. Known: ${all.map((s) => s.id).join(', ')}`);
  const rank = (s) => (ORDER.indexOf(s.group) + 1 || 99);
  return all.filter((s) => !only.length || only.includes(s.id)).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}
