#!/usr/bin/env bash
# Measures each sub-agent run for the efficiency loop (.keelson/playbooks/efficiency.md §1).
# SubagentStop: totals the sub-agent's tokens from its transcript (per request, de-duplicated by message id).
# PostToolUse (Agent/Task tool): adds tool calls and duration from the tool result, appends one JSON line to
# .keelson/metrics/usage.jsonl (local, git-ignored) and tells the agent the numbers for its run-ledger row.
# Never blocks anything: on missing data or errors it exits 0 quietly.
input=$(cat)
command -v jq >/dev/null 2>&1 || exit 0
event=$(echo "$input" | jq -r '.hook_event_name // empty' 2>/dev/null)
sid=$(echo "$input" | jq -r '.session_id // "unknown"' 2>/dev/null)
state="${TMPDIR:-/tmp}/keelson-ctx/usage"; mkdir -p "$state" 2>/dev/null || exit 0
find "$state" -name '*.json' -mtime +1 -exec rm -f {} + 2>/dev/null   # this hook's own stale temp files (e.g. background agents)

if [ "$event" = "SubagentStop" ]; then
  aid=$(echo "$input" | jq -r '.agent_id // empty')
  tp=$(echo "$input" | jq -r '.agent_transcript_path // empty')
  [ -n "$aid" ] && [ -f "$tp" ] || exit 0
  jq -R -c 'fromjson? // empty' "$tp" 2>/dev/null | jq -s -c '[.[] | select(.type == "assistant" and .message.usage != null) | {id: .message.id, u: .message.usage}]
    | unique_by(.id)
    | {requests: length,
       tokens_in: (map((.u.input_tokens // 0) + (.u.cache_creation_input_tokens // 0) + (.u.cache_read_input_tokens // 0)) | add // 0),
       tokens_cached: (map(.u.cache_read_input_tokens // 0) | add // 0),
       tokens_out: (map(.u.output_tokens // 0) | add // 0)}' > "$state/$sid-$aid.json" 2>/dev/null || rm -f "$state/$sid-$aid.json"
  exit 0
fi

[ "$event" = "PostToolUse" ] || exit 0
tool=$(echo "$input" | jq -r '.tool_name // empty')
case "$tool" in Agent|Task) ;; *) exit 0 ;; esac
status=$(echo "$input" | jq -r '.tool_response.status // empty')
[ "$status" = "completed" ] || exit 0   # background launches carry no usage
aid=$(echo "$input" | jq -r '.tool_response.agentId // empty')
calls=$(echo "$input" | jq -r '.tool_response.totalToolUseCount // empty')
ms=$(echo "$input" | jq -r '.tool_response.totalDurationMs // empty')
atype=$(echo "$input" | jq -r '.tool_response.agentType // .tool_input.subagent_type // "unknown"')
model=$(echo "$input" | jq -r '.tool_response.resolvedModel // empty')
[ -n "$calls" ] || [ -n "$ms" ] || exit 0
totals="{}"; f="$state/$sid-$aid.json"
[ -n "$aid" ] && [ -s "$f" ] && totals=$(cat "$f") && rm -f "$f"

line=$(jq -n -c --argjson t "$totals" --arg date "$(date +%Y-%m-%d)" --arg sid "$sid" --arg aid "$aid" --arg type "$atype" \
  --arg model "$model" --arg calls "$calls" --arg ms "$ms" \
  '{date: $date, session: $sid, agent_id: $aid, agent_type: $type, model: $model,
    tool_calls: ($calls | tonumber? // null), duration_ms: ($ms | tonumber? // null)} + $t')

root="${CLAUDE_PROJECT_DIR:-$(echo "$input" | jq -r '.cwd // empty')}"
[ -n "$root" ] && [ -d "$root/.keelson" ] || exit 0   # no Keelson install here: no log, no note
log="$root/.keelson/metrics/usage.jsonl"
[ -n "$aid" ] && [ -f "$log" ] && grep -qF "\"agent_id\":\"$aid\"" "$log" && exit 0   # already logged (plugin + project install both ran)
mkdir -p "$root/.keelson/metrics" 2>/dev/null && printf '%s\n' "$line" >> "$log"

msg=$(echo "$line" | jq -r '
  def k: if . == null then "n/r" elif . >= 1000000 then "\((. / 100000 | floor) / 10)M" elif . >= 1000 then "\(. / 1000 | round)k" else tostring end;
  def t: if . == null then "n/r" elif . >= 60000 then "\((. / 6000 | round) / 10)m" else "\(. / 1000 | round)s" end;
  "USAGE (Keelson): \(.agent_type) sub-agent: \(((.tokens_in // null) as $i | (.tokens_out // null) as $o | if $i == null then null else $i + $o end) | k) tokens (\(.tokens_out | k) out, \(.requests // "n/r") requests) / \(.tool_calls | k) tool calls, \(.duration_ms | t). Put these in its run-ledger row (efficiency.md §1)."')
jq -n --arg m "$msg" '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: $m}}'
