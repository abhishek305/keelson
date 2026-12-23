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

# Deploys and rollbacks are the engineer's to run (playbooks/factory.md §4). Only real commands count: awk drops comments and
# heredoc bodies and joins quoted text, so searches and commit messages that mention one pass. Dry runs and local clusters pass.
tools='kubectl|helm|helmfile|argocd|terraform|tofu|terragrunt|pulumi|vercel|fly|flyctl|npm|pnpm|yarn|docker|gh|gcloud|aws|cdk|serverless|sls|wrangler|firebase|netlify'
if [[ "$flat" =~ ($tools) ]]; then
  parts=$(printf '%s\n' "$flat" | awk -v tools="(^|[^A-Za-z0-9_-])($tools)(@[^[:space:]]+)?([[:blank:]]|\$)" '
    function flush() { if (out ~ tools) print out; out = "" }
    { line = $0
      if (here != "") { t = line; sub(/^\t+/, "", t); if (t == here) here = ""; next }
      n = length(line); prev = " "
      for (i = 1; i <= n; i++) {
        c = substr(line, i, 1)
        # $(...) inside double quotes is a command of its own, e.g. git commit -m "$(cat <<EOF ...)"
        if (q == "\"" && substr(line, i, 2) == "$(") { d++; sq[d] = out; dep[d] = 0; out = ""; q = ""; i++; prev = "("; continue }
        if (d && q == "" && c == "(") dep[d]++
        if (d && q == "" && c == ")" && dep[d]-- == 0) { flush(); out = sq[d] "_"; d--; q = "\""; prev = "x"; continue }
        if (q != "") { if (c == q) q = ""; else if (c == "\\" && q == "\"") i++; else out = out (c ~ /[[:blank:]]/ ? "_" : c); prev = "x"; continue }
        if (c == "\"" || c == "\047") { q = c; prev = "x"; continue }
        if (c == "\\") { i++; out = out "_"; prev = "x"; continue }
        if (c == "#" && prev ~ /[[:blank:];&|(]/) break
        if (c == "<" && substr(line, i, 2) == "<<" && substr(line, i, 3) != "<<<" && match(substr(line, i), /^<<-?[[:blank:]]*["\047\\]?[A-Za-z_][A-Za-z0-9_.-]*/) && line !~ /\(\([^)]*<</) {
          w = substr(line, i, RLENGTH); sub(/^<<-?[[:blank:]]*["\047\\]?/, "", w); next_here = w; i += RLENGTH - 1
          if (substr(line, i + 1, 1) ~ /["\047]/) i++
          prev = "x"; continue }
        if (c ~ /[;&|()`]/) flush(); else out = out c
        prev = c
      }
      if (q == "") flush(); else out = out "_"
      if (next_here != "") { here = next_here; next_here = "" }
    }
    END { flush() }')
  start="^${b}*((sudo(${b}+-u${b}+[^[:space:]]+)?|timeout${b}+[0-9]+[smh]?|env|time|nohup|exec|command|if|elif|while|until|then|do|else|xargs|npx|bunx|pnpm${b}+dlx|yarn${b}+dlx|!|\\{)(${b}+-[^[:space:]]+(${b}+([0-9]+|\\{\\}))?)*${b}+|[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*${b}+)*"
  o="(${b}+-[^[:space:]]+(${b}+[^-[:space:]][^[:space:]]*)?)*${b}+" # options before the subcommand, e.g. kubectl -n prod
  any="(${b}+[^[:space:]]+)*${b}+"
  deploy="${start}(kubectl${o}(apply|create|delete|replace|patch|scale|set|rollout${o}(undo|restart))|helm${o}(install|upgrade|rollback|uninstall)"
  deploy+="|helmfile${o}(apply|sync|destroy)|argocd${o}app${b}+(sync|rollback|delete|set)|(terraform|tofu|terragrunt|pulumi)${o}(apply|destroy|up)"
  deploy+="|vercel(@[^[:space:]]+)?(${b}+deploy${any}|${o})(--prod|--target[= ]production)|vercel${o}(promote|rollback)|(fly|flyctl|cdk|serverless|sls|wrangler|firebase)(@[^[:space:]]+)?${o}(deploy|destroy|rollback)"
  deploy+="|netlify${o}deploy${any}--prod|gcloud${o}((alpha|beta)${b}+)?(run|app|functions)${b}+deploy|aws${o}(ecs${b}+update-service|lambda${b}+update-function-code|cloudformation${b}+deploy|deploy${b}+create-deployment)"
  deploy+="|(npm|pnpm|yarn)${o}(npm${b}+)?publish|docker(${o}push|${o}(buildx${b}+)?build${any}--push|${o}compose${o}push)|gh${o}(workflow${b}+run|release${b}+create))([[:space:]]|\$)"
  safe="--dry-run([[:space:]]|\$|=(client|server|true))|${b}(--help|-h)([[:space:]]|\$)|--(kube-)?context[= ](kind-|k3d-|minikube|docker-desktop|rancher-desktop|orbstack|colima)|docker${b}+push${b}+(localhost|127\.0\.0\.1)[:/]"
  while IFS= read -r part; do
    [[ -n "$part" && "$part" =~ $deploy && ! "$part" =~ $safe ]] && block "deploying, publishing or rolling back is the engineer's to run; show them the command"
  done <<< "$parts"
fi
exit 0
