// Syntax check for every JS file, plus two house rules.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
let failed = false;
const fail = (msg) => { console.error(msg); failed = true; };
for (const dir of ['src', 'public', 'test', 'e2e', 'scripts']) {
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
    const file = `${dir}/${f}`;
    try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); } catch (e) { fail(`${file}: ${e.stderr}`); }
    const text = readFileSync(file, 'utf8');
    if (/^(test|e2e)$/.test(dir) && /\b(test|it|describe)\.(only|skip)\b|skip:\s*true/.test(text)) fail(`${file}: .only/.skip is not allowed`);
    if (dir === 'src' && /parseFloat|toFixed/.test(text)) fail(`${file}: money is integer cents`);
  }
}
process.exit(failed ? 1 : 0);
