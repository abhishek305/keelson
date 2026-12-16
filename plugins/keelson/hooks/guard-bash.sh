#!/usr/bin/env bash
# Blocks risky shell commands. Exit 2 = block and show the message to the agent.
cmd=$(jq -r '.tool_input.command // ""')
block() { echo "BLOCKED: $1. Ask the engineer." >&2; exit 2; }

[[ "$cmd" =~ git[[:space:]]+push.*(main|master|release) ]] && block "push to a protected branch"
[[ "$cmd" =~ rm[[:space:]]+-rf[[:space:]]+(/|~|\.)([[:space:]]|$) ]] && block "destructive rm"
[[ "$cmd" =~ (--no-verify) ]] && block "skipping git hooks"
[[ "$cmd" =~ (DROP[[:space:]]+(TABLE|DATABASE)|TRUNCATE[[:space:]]) ]] && block "destructive SQL"
[[ "$cmd" =~ (curl|wget).*(TOKEN|SECRET|PASSWORD|API_KEY) ]] && block "possible secret exfiltration"

# Where code can go: a new remote, a push to a raw URL, or a push of every branch can copy the whole repo out.
# Tags alone stay allowed (releases need them). Text that only mentions these commands is blocked too, like the rules above.
nl=$'\n'
flat=${cmd//\\$nl/ } # join lines continued with a backslash
q="[\"']?"
opts='([[:space:]]+-[^[:space:]]+([[:space:]]+[^-[:space:]][^[:space:]]*)?)*' # global options, e.g. git -C dir
git_remote="git${opts}[[:space:]]+remote([[:space:]]+-[^[:space:]]+)*[[:space:]]+(add|set-url)([[:space:]]|\$)"
git_config="git${opts}[[:space:]]+config[[:space:]]([^;&|${nl}]*[[:space:]])?${q}remote\.[^[:space:]]+\.(push)?url${q}[[:space:]]+[^[:space:];&|<>)]"
git_push="git${opts}[[:space:]]+push([[:space:]][^;&|${nl}]*)?[[:space:]]"
push_all="${git_push}${q}(--all|--branches|--mirror)([[:space:];&|)\"']|\$)"
push_url="${git_push}(--repo=)?${q}([A-Za-z+]+://|[^[:space:]/:@=]+@[^[:space:]/:]+:)"
[[ "$flat" =~ $git_remote || "$flat" =~ $git_config ]] && block "adding or changing a git remote decides where the code can be sent"
[[ "$flat" =~ $push_all ]] && block "pushing every branch"
[[ "$flat" =~ $push_url ]] && block "pushing to a URL instead of a known remote"
exit 0
