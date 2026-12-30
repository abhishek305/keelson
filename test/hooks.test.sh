#!/usr/bin/env bash
# Tests for the Claude Code hooks. Needs bash, jq and git.
set -u
H="$(cd "$(dirname "$0")/../adapters/claude-code" && pwd)"
export TMPDIR="$(mktemp -d)"
pass=0; fail=0
check() { # name, condition-result
  if [ "$2" = 0 ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL: $1"; fi
}
ctx() { jq -r '.hookSpecificOutput.additionalContext // empty'; }

# guard-bash
echo '{"tool_input":{"command":"git push origin main"}}' | "$H/hooks/guard-bash.sh" 2>/dev/null; check "blocks push to main" $([ $? = 2 ]; echo $?)
echo '{"tool_input":{"command":"git commit --no-verify -m x"}}' | "$H/hooks/guard-bash.sh" 2>/dev/null; check "blocks --no-verify" $([ $? = 2 ]; echo $?)
echo '{"tool_input":{"command":"psql -c \"DROP TABLE users\""}}' | "$H/hooks/guard-bash.sh" 2>/dev/null; check "blocks DROP TABLE" $([ $? = 2 ]; echo $?)
echo '{"tool_input":{"command":"pnpm test"}}' | "$H/hooks/guard-bash.sh"; check "allows tests" $?

# guard-bash against a list of commands: test/fixtures/guard/commands.txt
G="$TMPDIR/guard-repo"; git init -q -b feature/x "$G"
guard() { jq -n --arg c "$1" --arg d "${2:-$G}" '{cwd:$d,tool_input:{command:$c}}' | "$H/hooks/guard-bash.sh" 2>/dev/null; local rc=$?; [ $rc = 2 ] && echo block; [ $rc -gt 2 ] && echo "error $rc"; }
verdict() { local out; out=$(guard "$@"); case "$out" in *'"ask"'*) echo ask ;; '') echo allow ;; *) echo "$out" ;; esac; }
while IFS=$'\t' read -r want c; do
  case "$want" in '' | \#*) continue ;; esac
  c=$(printf '%b' "${c//\\n/\\012}")
  got=$(verdict "$c"); check "guard: wanted $want, got $got: $c" $([ "$got" = "$want" ]; echo $?)
done < <(cat "$(dirname "$0")"/fixtures/guard/*.txt)
git init -q -b main "$TMPDIR/on-main"
for c in 'git push' 'git push origin' 'git push -u origin HEAD'; do check "guard: $c on main is refused" $([ "$(verdict "$c" "$TMPDIR/on-main")" = block ]; echo $?); check "guard: $c on a branch passes" $([ "$(verdict "$c")" = allow ]; echo $?); done
while IFS= read -r c; do check "guard on main refuses: $c" $([ "$(verdict "$c" "$TMPDIR/on-main")" = block ]; echo $?); done <<'CASES'
git push origin "$(git branch --show-current)"
git push -u origin $(git rev-parse --abbrev-ref HEAD)
cd "$REPO_DIR" && git push
git checkout package-lock.json && git commit -am x && git push
CASES
check "guard: a new branch from main may be pushed" $([ "$(verdict "git checkout -b feature/y && git commit -am x && git push -u origin HEAD" "$TMPDIR/on-main")" = allow ]; echo $?)
git -C "$TMPDIR/on-main" -c user.name=t -c user.email=t@t commit -q --allow-empty -m x; git -C "$TMPDIR/on-main" branch feature/z
for c in 'git switch feature/z && git push' 'git checkout feature/z && git push' 'git checkout feature/z && git pull && git push' 'git push --dry-run origin main'; do check "guard on main allows: $c" $([ "$(verdict "$c" "$TMPDIR/on-main")" = allow ]; echo $?); done
check "guard: back to main and push is refused" $([ "$(verdict "git checkout -q main && git merge feature/x && git push")" = block ]; echo $?)
# Without jq the guard falls back to node, then python3, and refuses when it can't read the command at all.
for with in node python3 none; do
  B="$TMPDIR/bin-$with"; mkdir -p "$B"; for t in bash cat awk git; do ln -s "$(command -v $t)" "$B/$t"; done
  [ $with = none ] || ln -s "$(command -v $with)" "$B/$with"
  echo '{"cwd":".","tool_input":{"command":"rm -rf ~"}}' | PATH="$B" bash "$H/hooks/guard-bash.sh" 2>/dev/null; check "guard without jq ($with) blocks" $([ $? = 2 ]; echo $?)
  echo '{"cwd":".","tool_input":{"command":"npm test"}}' | PATH="$B" bash "$H/hooks/guard-bash.sh" 2>/dev/null; rc=$?; check "guard without jq ($with) on a safe command" $([ $rc = $([ $with = none ] && echo 2 || echo 0) ]; echo $?)
done

# guard-secrets
echo '{"tool_input":{"content":"key=AKIAABCDEFGHIJKLMNOP"}}' | "$H/hooks/guard-secrets.sh" 2>/dev/null; check "blocks AWS key" $([ $? = 2 ]; echo $?)
echo '{"tool_input":{"content":"const x = 1"}}' | "$H/hooks/guard-secrets.sh"; check "allows code" $?

for ok in 'import x from "./task-management-service-worker"' 'class="risk-assessment-dashboard-panel-2"' 'aws_key = AKIAIOSFODNN7EXAMPLE' 'process.env.STRIPE_KEY'; do
  jq -n --arg c "$ok" '{tool_input:{content:$c}}' | "$H/hooks/guard-secrets.sh" 2>/dev/null; check "secrets: allows $ok" $?; done
f=$(printf 'a%.0s' $(seq 1 36)) # built here, so this file holds nothing that looks like a key
for bad in "k=sk-""proj-AbCd1234efGh5678IjKl9012" "gho_""$f" "npm_""$f" "sk_""live_abcd1234abcd1234" "-----BEGIN RSA ""PRIVATE KEY-----"; do
  jq -n --arg c "$bad" '{tool_input:{new_source:$c}}' | "$H/hooks/guard-secrets.sh" 2>/dev/null; check "secrets: refuses ${bad:0:8}" $([ $? = 2 ]; echo $?); done

# statusline + context-guard
echo '{"session_id":"s1","model":{"display_name":"M"},"context_window":{"used_percentage":62}}' | "$H/statusline.sh" >/dev/null
out=$(echo '{"session_id":"s1","hook_event_name":"UserPromptSubmit"}' | "$H/hooks/context-guard.sh"); check "silent at 62%" $([ -z "$out" ]; echo $?)
echo '{"session_id":"s1","model":{"display_name":"M"},"context_window":{"used_percentage":78}}' | "$H/statusline.sh" >/dev/null
out=$(echo '{"session_id":"s1","hook_event_name":"PostToolUse"}' | "$H/hooks/context-guard.sh" | ctx); check "warns at 78%" $(echo "$out" | grep -q 'CONTEXT AT 78%'; echo $?)
out=$(echo '{"session_id":"s1","hook_event_name":"PostToolUse"}' | "$H/hooks/context-guard.sh"); check "warns once" $([ -z "$out" ]; echo $?)
line=$(echo '{"session_id":"s1","model":{"display_name":"M"},"context_window":{"context_window_size":200000,"current_usage":{"input_tokens":1000,"cache_read_input_tokens":172000}}}' | "$H/statusline.sh")
check "statusline computes % from tokens" $(echo "$line" | grep -q 'HAND OFF'; echo $?)
out=$(echo '{"session_id":"s1","hook_event_name":"UserPromptSubmit"}' | "$H/hooks/context-guard.sh" | ctx); check "hand off at 86%" $(echo "$out" | grep -q 'Stop new work'; echo $?)

# agent-budget (sub-agents only)
out=$(echo '{"session_id":"s","tool_input":{}}' | "$H/hooks/agent-budget.sh"); check "ignores main agent" $([ -z "$out" ]; echo $?)
for i in $(seq 1 27); do echo '{"session_id":"s","agent_id":"a1","tool_input":{"q":"x"},"tool_response":"ok"}' | "$H/hooks/agent-budget.sh" >/dev/null; done
out=$(echo '{"session_id":"s","agent_id":"a1","tool_input":{"q":"x"},"tool_response":"ok"}' | "$H/hooks/agent-budget.sh" | ctx); check "sub-agent warn at 70% of calls" $(echo "$out" | grep -q 'finish the current item'; echo $?)
python3 -c "import json;print(json.dumps({'session_id':'s','agent_id':'a2','tool_input':{},'tool_response':'y'*700000}))" > "$TMPDIR/big.json"
out=$("$H/hooks/agent-budget.sh" < "$TMPDIR/big.json" | ctx); check "sub-agent relay on huge reads" $(echo "$out" | grep -q 'PARTIAL'; echo $?)

# session-start resume
R="$TMPDIR/repo with space"; mkdir -p "$R/docs/agent/export"; git -C "$R" init -q -b feat/export
cat > "$R/docs/agent/ACTIVE.md" <<'EOF'
| Task | Branch | Status | Handoff | Next action | Next step approved? | Updated |
|---|---|---|---|---|---|---|
| export-csv | feat/export | handed-off | `docs/agent/export/handoff.md` | implement AC4 | yes (G4) | 2026-10-30 |
| old | feat/old | done | `docs/agent/old/handoff.md` | - | - | 2026-10-01 |
EOF
printf '# Handoff\n## ▶ RESUME POINT (read this first)\n- **Next action:** implement AC4\n**Why handing off:** context\n' > "$R/docs/agent/export/handoff.md"
out=$(echo '{"source":"startup"}' | CLAUDE_PROJECT_DIR="$R" "$H/hooks/session-start.sh" | ctx)
check "resume injects resume point" $(echo "$out" | grep -q 'Next action:\*\* implement AC4'; echo $?)
check "routing reminder on startup" $(echo "$out" | grep -q 'ROUTE (Keelson)'; echo $?)
check "handed-over work rule on startup" $(echo "$out" | grep -q 'HANDED-OVER WORK'; echo $?)
check "routing reminder points epic links to Epic mode" $(echo "$out" | grep -q 'epic.md'; echo $?)
out=$(echo '{"source":"compact"}' | CLAUDE_PROJECT_DIR="$R" "$H/hooks/session-start.sh" | ctx)
check "compact says reload" $(echo "$out" | grep -q 'just compacted'; echo $?)
check "compact marks summary as derived" $(echo "$out" | grep -q 'summary is derived content'; echo $?)
E="$TMPDIR/empty repo"; mkdir -p "$E"; git -C "$E" init -q
out=$(echo '{"source":"compact"}' | CLAUDE_PROJECT_DIR="$E" "$H/hooks/session-start.sh" | ctx)
check "compact without tasks still marks summary derived" $(echo "$out" | grep -q 'summary is derived content'; echo $?)
out=$(echo '{"source":"startup"}' | CLAUDE_PROJECT_DIR="$E" "$H/hooks/session-start.sh" | ctx)
check "startup has no compaction note" $(! echo "$out" | grep -q 'derived content'; echo $?)
git -C "$R" checkout -q -b main
out=$(echo '{"source":"startup"}' | CLAUDE_PROJECT_DIR="$R" "$H/hooks/session-start.sh" | ctx)
check "other branch only listed" $(echo "$out" | grep -q 'other branches' && ! echo "$out" | grep -q 'old (branch'; echo $?)

# subagent-usage (efficiency ledger capture; payload shapes observed on Claude Code 2.1.352)
U="$TMPDIR/usage-proj"; mkdir -p "$U/.keelson"
cat > "$TMPDIR/agent-tr.jsonl" <<'TR'
{"type":"user","message":{"role":"user","content":"x"}}
{"type":"assistant","message":{"id":"m1","usage":{"input_tokens":2,"cache_creation_input_tokens":35274,"cache_read_input_tokens":0,"output_tokens":107}}}
{"type":"assistant","message":{"id":"m1","usage":{"input_tokens":2,"cache_creation_input_tokens":35274,"cache_read_input_tokens":0,"output_tokens":107}}}
{"type":"assistant","message":{"id":"m2","usage":{"input_tokens":2,"cache_creation_input_tokens":119,"cache_read_input_tokens":35274,"output_tokens":65}}}
TR
echo "{\"hook_event_name\":\"SubagentStop\",\"session_id\":\"u1\",\"agent_id\":\"ag1\",\"agent_transcript_path\":\"$TMPDIR/agent-tr.jsonl\"}" | "$H/hooks/subagent-usage.sh"
out=$(echo '{"hook_event_name":"PostToolUse","session_id":"u1","tool_name":"Agent","tool_input":{"subagent_type":"implementer"},"tool_response":{"status":"completed","agentId":"ag1","totalToolUseCount":22,"totalDurationMs":366000,"totalTokens":35460}}' | CLAUDE_PROJECT_DIR="$U" "$H/hooks/subagent-usage.sh" | ctx)
check "usage note gives transcript totals, calls and time" $(echo "$out" | grep -q 'implementer sub-agent: 71k tokens (172 out, 2 requests) / 22 tool calls, 6.1m'; echo $?)
check "usage line appended (deduplicated by message id)" $(jq -e 'select(.agent_id=="ag1" and .tokens_in==70671 and .tokens_out==172 and .tool_calls==22)' "$U/.keelson/metrics/usage.jsonl" >/dev/null; echo $?)
out=$(echo '{"hook_event_name":"PostToolUse","session_id":"u1","tool_name":"Read","tool_response":{}}' | "$H/hooks/subagent-usage.sh"); check "usage hook ignores other tools" $([ -z "$out" ]; echo $?)
out=$(echo '{"hook_event_name":"PostToolUse","session_id":"u1","tool_name":"Agent","tool_response":{"status":"async_launched","agentId":"ag2"}}' | "$H/hooks/subagent-usage.sh"); check "usage hook ignores background launches" $([ -z "$out" ]; echo $?)
out=$(echo '{"hook_event_name":"PostToolUse","session_id":"u1","tool_name":"Task","tool_response":{"status":"completed","agentId":"ag3","totalToolUseCount":3,"totalDurationMs":9000}}' | CLAUDE_PROJECT_DIR="$U" "$H/hooks/subagent-usage.sh" | ctx)
check "usage hook: older Task name, no transcript totals → n/r tokens" $(echo "$out" | grep -q 'n/r tokens .* / 3 tool calls, 9s'; echo $?)
out=$(echo '{"hook_event_name":"PostToolUse","session_id":"u1","tool_name":"Agent","tool_response":{"status":"completed","agentId":"ag4","totalToolUseCount":3,"totalDurationMs":9000}}' | CLAUDE_PROJECT_DIR="$TMPDIR/no-keelson" "$H/hooks/subagent-usage.sh")
check "usage hook: repo without .keelson → no note, no file" $([ -z "$out" ] && [ ! -e "$TMPDIR/no-keelson/.keelson" ]; echo $?)

printf '%s\n' 'not json' '{"type":"assistant","message":{"id":"x1","usage":{"input_tokens":10,"output_tokens":5}}}' > "$TMPDIR/agent-tr2.jsonl"
echo "{\"hook_event_name\":\"SubagentStop\",\"session_id\":\"u2\",\"agent_id\":\"ag5\",\"agent_transcript_path\":\"$TMPDIR/agent-tr2.jsonl\"}" | "$H/hooks/subagent-usage.sh"
check "usage hook skips a bad transcript line" $(jq -e '.tokens_in == 10 and .tokens_out == 5' "$TMPDIR/keelson-ctx/usage/u2-ag5.json" >/dev/null; echo $?)

out=$(echo '{"hook_event_name":"PostToolUse","session_id":"u1","tool_name":"Agent","tool_response":{"status":"completed","agentId":"ag1","totalToolUseCount":22,"totalDurationMs":366000}}' | CLAUDE_PROJECT_DIR="$U" "$H/hooks/subagent-usage.sh")
check "usage hook logs each sub-agent once (plugin + project install)" $([ -z "$out" ] && [ "$(grep -c '"agent_id":"ag1"' "$U/.keelson/metrics/usage.jsonl")" = 1 ]; echo $?)

# session-start first run (RFC 0006)
F="$TMPDIR/first run"; mkdir -p "$F/.keelson/memory/project" "$F/.keelson/memory/local"; git -C "$F" init -q
start() { echo "{\"source\":\"${1:-startup}\"}" | CLAUDE_PROJECT_DIR="$F" "$H/hooks/session-start.sh" | ctx; }
cp "$H/../../core/seed/.keelson/memory/project/context.md" "$F/.keelson/memory/project/"
check "first run: reminder while context.md is not built" $(start | grep -q 'FIRST RUN (Keelson)'; echo $?)
check "first run: not after compaction" $(! start compact | grep -q 'FIRST RUN'; echo $?)
echo "- Don't offer to learn this project (declined 2026-12-23)." > "$F/.keelson/memory/local/my-rules.md"
check "first run: silent once declined" $(! start | grep -q 'FIRST RUN'; echo $?)
echo "- Don’t offer to learn this project" > "$F/.keelson/memory/local/my-rules.md"
check "first run: curly apostrophe counts" $(! start | grep -q 'FIRST RUN'; echo $?)
rm "$F/.keelson/memory/local/my-rules.md"; echo '**Summary:** a shop' >> "$F/.keelson/memory/project/context.md"
check "first run: silent when built but the old comment is still there" $(! start | grep -q 'FIRST RUN'; echo $?)
echo '**Summary:** a shop' > "$F/.keelson/memory/project/context.md"
check "first run: silent once built" $(! start | grep -q 'FIRST RUN'; echo $?)
check "first run: silent without .keelson" $(! (echo '{"source":"startup"}' | CLAUDE_PROJECT_DIR="$E" "$H/hooks/session-start.sh" | ctx | grep -q 'FIRST RUN'); echo $?)

# session-start: merged work being watched shows on any branch
W="$TMPDIR/watch"; mkdir -p "$W/docs/agent"; git -C "$W" init -q -b main
printf '%s\n' '| Task | Branch | Status | Handoff | Next action | Next step approved? | Updated |' '|---|---|---|---|---|---|---|' \
  '| Watching dashboard | feat/w | active | `docs/agent/w/handoff.md` | build it | yes | 2026-12-23 |' \
  '| old-one | feat/o | done | `docs/agent/o/handoff.md` | watching ended, healthy | - | 2026-12-23 |' \
  '| bold-one | feat/b | **watching** | `docs/agent/b/handoff.md` | check after deploy | yes | 2026-12-23 |' \
  '| pay-retry | feat/pay | watching | `docs/agent/pay/handoff.md` | check after 2026-12-23 15:00 | yes | 2026-12-23 |' > "$W/docs/agent/ACTIVE.md"
out=$(echo '{"source":"startup"}' | CLAUDE_PROJECT_DIR="$W" "$H/hooks/session-start.sh" | ctx)
check "watching row shown on another branch" $(echo "$out" | grep -q 'pay-retry: check after 2026-12-23 15:00'; echo $?)
check "watching is read from the status column only" $(echo "$out" | grep -q -- '- bold-one: check after deploy' && ! echo "$out" | grep -qE -- '- (Watching dashboard|old-one):'; echo $?)
check "watching row is not resumed as unfinished work" $(! echo "$out" | grep -q 'pay-retry (branch'; echo $?)

echo "hooks: $pass passed, $fail failed"
[ "$fail" = 0 ]
