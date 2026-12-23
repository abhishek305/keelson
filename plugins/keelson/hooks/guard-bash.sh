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
# [[:blank:]], not [[:space:]]: a match must stay on one line of a multi-line script.
nl=$'\n'; b='[[:blank:]]'; q="[\"']?"
flat=${cmd//\\$nl/ } # join lines continued with a backslash
opts="(${b}+-[^[:space:]]+(${b}+(\"[^\"]*\"|'[^']*'|[^-[:space:]][^[:space:]]*))?)*" # global options, e.g. git -C dir
end="([[:space:];&|<>)\"']|\$)"
git_remote="git${opts}${b}+remote(${b}+-[^[:space:]]+)*${b}+${q}(add|set-url)${end}"
git_config="git${opts}${b}+config${b}([^;&|${nl}]*${b})?${q}[Rr]emote\.[^[:space:]]+\.([Pp][Uu][Ss][Hh])?[Uu][Rr][Ll]${q}${b}+([^[:space:]0-9;&|<>)#]|[0-9]+[^[:space:]0-9;&|<>)])"
git_push="git${opts}${b}+push(${b}[^;&|${nl}]*)?${b}"
push_all="${git_push}${q}(--all|--branches|--mirror)${end}"
push_url="${git_push}(--repo=)?${q}([A-Za-z+]+://|[^[:space:]/:@=]+@[^[:space:]/:]+:)"
[[ "$flat" =~ $git_remote ]] && block "adding or changing a git remote decides where the code can be sent"
# One command at a time, and only flags before the key count, so a read (--get, --unset) near a write doesn't excuse it.
[[ "$flat" == *[Rr]emote.* ]] && while IFS= read -r part; do
  [[ "$part" =~ $git_config && ! "${part%%[Rr]emote.*}" =~ --(get|unset) ]] && block "adding or changing a git remote decides where the code can be sent"
done <<< "${flat//[;&|]/$nl}"
[[ "$flat" =~ $push_all ]] && block "pushing every branch"
[[ "$flat" =~ $push_url ]] && block "pushing to a URL instead of a known remote"

# Deploys and rollbacks are the engineer's to run (playbooks/factory.md §4). Only at the start of a command, so text and
# searches that mention one pass. Dry runs and local clusters pass too.
if [[ "$flat" =~ (kubectl|helm|argocd|terraform|tofu|pulumi|vercel|fly|flyctl|npm|pnpm|yarn|docker|gh) ]]; then
  start="^${b}*(sudo${b}+)?([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*${b}+)*"
  o="(${b}+-[^[:space:]]+(${b}+[^-[:space:]][^[:space:]]*)?)*${b}+" # options before the subcommand, e.g. kubectl -n prod
  deploy="${start}(kubectl${o}(apply|delete|replace|patch|scale|set|rollout${b}+(undo|restart))|helm${o}(install|upgrade|rollback|uninstall)"
  deploy+="|argocd${o}app${b}+(sync|rollback|delete|set)|(terraform|tofu|pulumi)${o}(apply|destroy|up)|(fly|flyctl)${o}deploy"
  deploy+="|vercel(${b}+[^[:space:]]+)*${b}+(--prod|promote|rollback)|vercel${b}+(promote|rollback)|(npm|pnpm|yarn)${o}publish|docker${o}push|gh${o}(workflow${b}+run|release${b}+create))${end}"
  safe="--dry-run|--context[= ](kind-|k3d-|minikube|docker-desktop|rancher-desktop)"
  while IFS= read -r part; do
    [[ "$part" =~ $deploy && ! "$part" =~ $safe ]] && block "deploying, publishing or rolling back is the engineer's to run; show them the command"
  done <<< "${flat//[;&|(]/$nl}"
fi
exit 0
