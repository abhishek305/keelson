# Efficiency rules (team-owned, learned from run ledgers)

Measured lessons about which model tier, effort, slice size and test scope work best in this repo. Written by the efficiency retro (`.keelson/playbooks/efficiency.md`), one row per change, only after approval. Commit changes via PR like code. `node .keelson/scripts/metrics.js` reads this table, so keep the formats:
- **Change:** start with `up:`, `down:` (to a cheaper tier or effort), `spec:`, `scope:` or `harness:`.
- **Measure:** the one measure the trial must improve: `attempts`, `tool_calls`, `tokens` or `time`.
- **Baseline:** `fp <first-pass>/<slices> · <measure> <median> · n <slices>`, e.g. `fp 1/4 · attempts 2.5 · n 4`.
- **Since:** the last ledger date counted (`YYYY-MM-DD`); later rows of this kind are new.
- **Status:** `trial` (being measured) · `kept` (proven, applied at planning) · `reverted` (didn't help; kept so it isn't retried blindly).

| ID | Kind | Change | Measure | Baseline | Trial result | Status | Since | Source (run logs; excluded slices) |
|---|---|---|---|---|---|---|---|---|
