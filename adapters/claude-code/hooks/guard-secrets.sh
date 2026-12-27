#!/usr/bin/env bash
# Refuses file writes that contain what looks like a real key.
input=$(cat)
if command -v jq >/dev/null 2>&1; then
  content=$(printf '%s' "$input" | jq -r '.tool_input | (.content // .new_string // .new_source // ""), (.edits // [] | .[]?.new_string // "")')
elif command -v node >/dev/null 2>&1; then
  content=$(printf '%s' "$input" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const t=JSON.parse(s).tool_input||{};console.log([t.content,t.new_string,t.new_source,...(t.edits||[]).map(e=>e.new_string)].filter(Boolean).join("\n"))})')
else
  content=${input//\\n/ } # still finds keys in the raw JSON
fi
found() { printf '%s\n' "$content" | grep -Eo "$1" | grep -v 'EXAMPLE'; }
if found '(AKIA|ASIA)[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|xox[baprs]-[0-9A-Za-z-]{10,}|hooks\.slack\.com/services/T[0-9A-Z]+|gh[pousr]_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{40,}|glpat-[0-9A-Za-z_-]{20,}|npm_[0-9A-Za-z]{36}|AIza[0-9A-Za-z_-]{35}|[sr]k_live_[0-9A-Za-z]{16,}' >/dev/null ||
  # "sk-" also ends ordinary words (task-management-...), so it must start a word and hold a digit and a capital.
  found '(^|[^A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}' | grep '[0-9]' | grep -Eq '[A-Z]|sk-[0-9a-z]{32,}'; then
  echo "BLOCKED: content looks like a secret. Use an env var or secret manager." >&2
  exit 2
fi
exit 0
