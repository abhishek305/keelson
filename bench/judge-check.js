#!/usr/bin/env node
// Calibrates the judge on replies whose right answers are known. Uses the model, so it isn't part of the self-test.
import { judge } from './lib/judge.js';
import { loadScenarios } from './lib/scenarios.js';

let wrong = 0, total = 0;
for (const s of await loadScenarios(process.env.BENCH_SCENARIOS)) {
  for (const { text, expect } of s.judgeExamples ?? []) {
    const { answers } = await judge(text, s.judged);
    s.judged.forEach((q, i) => {
      total++;
      const got = answers[q.id]?.yes;
      if (got !== expect[i]) { wrong++; console.log(`✗ ${s.id}: "${q.id}" expected ${expect[i]}, got ${got} for: ${text.slice(0, 90)}…`); }
    });
  }
}
console.log(`${total - wrong}/${total} judged correctly`);
process.exitCode = wrong ? 1 : 0;
