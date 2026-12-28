#!/usr/bin/env bash
# Looks at every shell command before it runs. A seat belt against accidents and hijacked instructions, not a sandbox.
#   exit 2      = refused, with the reason shown to the agent
#   "ask" JSON  = the engineer decides (work or shared things could be lost)
# It splits the command into words the way a shell does, so text that only mentions a command (a commit message, a grep)
# passes, and quotes, pipes, `bash -c` and flags in another order don't hide one. Cases: test/fixtures/guard/commands.txt.
input=$(cat); bad=0
if command -v jq >/dev/null 2>&1; then
  cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""') || bad=1; dir=$(printf '%s' "$input" | jq -r '.cwd // "."')
elif command -v node >/dev/null 2>&1; then
  get='let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(String((process.argv[1]=="cwd"?j.cwd:(j.tool_input||{}).command)||""))})'
  cmd=$(printf '%s' "$input" | node -e "$get" command) || bad=1; dir=$(printf '%s' "$input" | node -e "$get" cwd)
elif command -v python3 >/dev/null 2>&1; then
  get='import json,sys;j=json.load(sys.stdin);sys.stdout.write(str((j.get("cwd") if sys.argv[1]=="cwd" else j.get("tool_input",{}).get("command")) or ""))'
  cmd=$(printf '%s' "$input" | python3 -c "$get" command) || bad=1; dir=$(printf '%s' "$input" | python3 -c "$get" cwd)
else
  echo "BLOCKED: Keelson's command guard needs jq, node or python3 to read commands. Ask the engineer to install jq." >&2; exit 2
fi
if [ -z "$cmd" ]; then
  [ "$bad" = 1 ] && { echo "BLOCKED: Keelson's command guard could not read the hook input. Ask the engineer." >&2; exit 2; }
  exit 0
fi

verdict=$(printf '%s' "$cmd" | awk '
function say(kind, why) { print kind "\t" why }
function base(x) { sub(/.*\//, "", x); return x }
# Position of the ) that closes a $( opened just before i. Skips quotes and here-documents.
function closing(s, i,   n, c, q, level, m, word, arith) {
  n = length(s); level = 1
  for (; i <= n; i++) {
    c = substr(s, i, 1)
    if (q != "") { if (c == "\\" && q == "\"") i++; else if (q == "\"" && substr(s, i, 2) == "$(") i = closing(s, i + 2); else if (c == q) q = ""; continue }
    if (c == "\\") { i++; continue }
    if (c == "\"" || c == "\047") { q = c; continue }
    if (substr(s, i, 2) == "((") arith = 1
    if (substr(s, i, 2) == "))") arith = 0
    if (substr(s, i, 2) == "<<" && !arith && substr(s, i, 3) != "<<<") {
      word = heredocWord(s, i + 2); m = heredocEnd(s, i, word); if (m) { i = m; continue }
    }
    if (c == "(") level++
    if (c == ")" && --level == 0) return i
  }
  return n + 1
}
function heredocWord(s, i,   t) { t = substr(s, i, 200); sub(/^-?[ \t]*/, "", t); gsub(/["\047\\]/, "", t); match(t, /^[A-Za-z0-9_.!-]+/); return RLENGTH > 0 ? substr(t, 1, RLENGTH) : "" }
# Position of the last character of the here-document that starts on the line of i. Sets BODY.
function heredocEnd(s, i, word,   nl, rest, line, at) {
  BODY = ""; if (word == "") return 0
  nl = index(substr(s, i), "\n"); if (!nl) return 0
  at = i + nl
  while (at <= length(s)) {
    rest = substr(s, at); nl = index(rest, "\n"); line = nl ? substr(rest, 1, nl - 1) : rest
    if (line ~ "^\t*" word "[ \t)]*$") return at + index(line, word) - 1 + length(word) - 1
    BODY = BODY line "\n"; at += length(line) + 1
  }
  return length(s)
}
function push(d) { if (has) { if (skip) skip = 0; else W[d, C[d], ++K[d, C[d]]] = tok } tok = ""; has = 0 }
function nextCommand(d) { push(d); skip = 0; C[d]++; K[d, C[d]] = 0 }
function flush(d,   i, piped) {
  push(d); skip = 0; piped = ""
  for (i = 1; i <= C[d]; i++) { check(d, i, piped H[d]); piped = piped textOf(d, i) "\n" }
  C[d] = 1; K[d, 1] = 0; H[d] = ""
}
function textOf(d, i,   t, j) { t = ""; for (j = 1; j <= K[d, i]; j++) t = t W[d, i, j] " "; return t }
function nested(s, d,   a, b, c) { a = tok; b = has; c = skip; tok = ""; has = 0; skip = 0; parse(s, d + 1); tok = a; has = b; skip = c }
function parse(s, d,   n, i, c, two, q, j, word, waiting, stop, arith) {
  if (d > 6) return
  C[d] = 1; K[d, 1] = 0; H[d] = ""; n = length(s); q = ""; waiting = ""
  for (i = 1; i <= n; i++) {
    c = substr(s, i, 1); two = substr(s, i, 2)
    if (q == "\047") { if (c == q) q = ""; else tok = tok c; continue }
    if (c == "\\") {
      if (substr(s, i + 1, 1) == "\n") { i++; continue }
      if (q == "\"" && substr(s, i + 1, 1) !~ /[$`"\\]/) { tok = tok c; continue }
      i++; tok = tok substr(s, i, 1); has = 1; continue
    }
    if (two == "$(" && substr(s, i, 3) != "$((") { j = closing(s, i + 2); nested(substr(s, i + 2, j - i - 2), d); tok = tok "$()"; has = 1; i = j; continue }
    if (c == "`") { j = index(substr(s, i + 1), "`"); if (j) { nested(substr(s, i + 1, j - 1), d); tok = tok "$()"; has = 1; i += j; continue } }
    if (q == "\"") { if (c == q) q = ""; else tok = tok c; continue }
    if (c == "$" && substr(s, i + 1, 1) == "\047") continue
    if (c == "\"" || c == "\047") { q = c; has = 1; continue }
    if (c == "#" && !has) { j = index(substr(s, i), "\n"); if (!j) break; i += j - 2; continue }
    if (two == "((") arith = 1
    if (two == "))") arith = 0
    if (two == "<<" && !arith && substr(s, i, 3) != "<<<") { push(d); waiting = heredocWord(s, i + 2); stop = heredocEnd(s, i, waiting); if (stop) { H[d] = BODY; if (substr(s, i, 40) !~ /^<<-?[ \t]*["\047\\]/) { j = BODY; substitutions(j, d); backticks(j, d) } } i += 1; skip = 1; continue }
    if (c == "\n") {
      if (waiting != "") { if (stop) i = stop; waiting = "" }
      arith = 0
      flush(d); continue
    }
    if (c ~ /[ \t\r]/) { push(d); continue }
    if (c == ">" || c == "<") { if (tok ~ /^[0-9]+$/) { tok = ""; has = 0 } push(d); while (substr(s, i + 1, 1) ~ /[>&|<]/) i++; if (c == ">") skip = 1; continue }
    if (c == "&" && substr(s, i + 1, 1) == ">") { push(d); i++; skip = 1; continue }
    if (c == "|" && two != "||") { if (substr(s, i + 1, 1) == "&") i++; nextCommand(d); continue }
    if (c ~ /[;&|()]/) { flush(d); continue }
    tok = tok c; has = 1
  }
  flush(d)
}
function substitutions(t, d,   i, j) {
  while (i = index(t, "$(")) { if (substr(t, i, 3) != "$((") { j = closing(t, i + 2); nested(substr(t, i + 2, j - i - 2), d); t = substr(t, j + 1) } else t = substr(t, i + 3) }
}
function backticks(t, d,   i, j) {
  gsub(/\\`/, "", t)
  while (i = index(t, "`")) { t = substr(t, i + 1); j = index(t, "`"); if (!j) return; nested(substr(t, 1, j - 1), d); t = substr(t, j + 1) }
}
function secretFile(x,   b) {
  if (x ~ /^:(!|\^|\(exclude\))/) return 0
  b = base(x)
  if (b ~ /^\.env(\*|(\.[A-Za-z0-9_*-]+)*)$/ && b !~ /\.(example|sample|template|dist|md|ts)(\*)?$/) return 1
  return b ~ /^id_(rsa|dsa|ecdsa|ed25519)$/ || x ~ /\.aws\/credentials$/ || b == ".netrc"
}
function fileOf(x) { x = substr(x, index(x, "@") + 1); sub(/;.*/, "", x); return x }
function everything(x) {
  gsub(/\$\{HOME\}|\$HOME/, "~", x); gsub(/\$\{PWD\}|\$PWD/, ".", x)
  while (sub(/^(\.\.?|~)\/\.\.?(\/|$)/, "..", x)); sub(/\/\.\*$|\/\*\*$/, "/*", x)
  if (x ~ /^\/(home|Users)\/[^\/]+\/?\*?$/) return 1
  if (x ~ /^\/(etc\/[^\/]+|usr\/(local|bin|sbin|lib|share|include)|var\/(lib|log|www))\/?\*?$/) return 1
  if (x ~ /^\/tmp\/?\*?$/) return 0
  return x ~ /^(~|\.|\.\.|\/)?\/?\*?$/ && x != "" || x ~ /^\/[^\/]+\/?\*?$/ || x ~ /^(\.\/)?\.git\/?$/
}
# Where a push without a branch name goes: the latest move in this command counts.
function goesTo(at) { if (BR != "") at = "=" BR; if (MAYBE != "") say("maybe", MAYBE "|" at); else say("branch", at) }
function isUrl(x) { return x ~ /^[A-Za-z+]+:\/\// || x ~ /^[^\/:@=]+@[^\/:]+:/ }
# SQL without its strings and comments, read in order: either can contain the start of the other.
function withoutText(t,   i, n, c, two, out, j) {
  n = length(t); out = ""
  for (i = 1; i <= n; i++) {
    c = substr(t, i, 1); two = substr(t, i, 2)
    if (c == "\047") { j = index(substr(t, i + 1), "\047"); if (!j) return out substr(t, i); i += j; out = out "\047\047"; continue }
    if (two == "--" && substr(t, i + 2, 1) ~ /[ \t]/ && (i == 1 || substr(t, i - 1, 1) ~ /[ \t\n;]/)) { j = index(substr(t, i), "\n"); if (!j) return out; i += j - 2; continue }
    if (c == "\"" && index(substr(t, i + 1), "\"")) { j = index(substr(t, i + 1), "\""); out = out substr(t, i, j + 1); i += j; continue }
    if (two == "/*" && substr(t, i + 2, 1) != "!") { j = index(substr(t, i + 2), "*/"); if (!j) return out; i += j + 2; out = out " "; continue }
    out = out c
  }
  return out
}
function sql(text) {
  text = withoutText(tolower(text)); gsub(/truncate on /, "", text); gsub(/\n/, " ", text)
  if (text ~ /drop[ \t\n]+(table|database|schema)|truncate[ \t\n]+(table[ \t\n]+)?[a-z_"`]/) say("block", "destructive SQL")
  gsub(/;/, "\n", text)
  n_sql = split(text, lines_sql, "\n")
  for (i_sql = 1; i_sql <= n_sql; i_sql++) if (lines_sql[i_sql] ~ /delete[ \t]+from[ \t]+[^ \t]+/ && lines_sql[i_sql] !~ /[ \t]where([ \t(]|$)/) say("block", "deleting every row of a table")
}
# Commands that change what other people use: deploys, rollbacks, published images. Dry runs, help, local clusters and
# dev or test namespaces pass, and so do routine restarts and CI runs.
function deploys(name, a,   o, t) {
  if (a ~ / --dry-run( |$|=(client|server|true))| (--help|-h)( |$)| --(kube-)?context[= ](kind-|k3d-|minikube|docker-desktop|rancher-desktop|orbstack|colima)/) return 0
  if (a ~ / (-n|--namespace)[ =]?(dev|test|local|preview)([-_][^ ]*)?( |$)/ && a !~ / (-n|--namespace)[ =]?[^ ]*prod/) return 0
  o = "^( -[^ ]+( [^ -][^ ]*)?)*" # options before the subcommand, e.g. kubectl -n prod
  if (name == "kubectl") return a !~ (o " create token ") && a ~ (o " (apply|create|replace|patch|scale|set|rollout( -[^ ]+( [^ -][^ ]*)?)* undo)( |$)")
  if (name == "helm") return a ~ (o " (install|upgrade|rollback)( |$)")
  if (name == "helmfile") return a ~ (o " (apply|sync|destroy)( |$)")
  if (name == "argocd") return a ~ (o " app (sync|rollback|delete|set)( |$)")
  if (name ~ /^(terragrunt|pulumi)$/) return a ~ (o " (run-all |stack run )?(apply|destroy|up)( |$)")
  if (name == "vercel") return a ~ (o " (promote|rollback)( |$)") || a ~ (o " (--prod|--target[= ]production)( |$)") || a ~ (o " deploy( .*)? (--prod|--target[= ]production)( |$)")
  if (name ~ /^(fly|flyctl|cdk|serverless|sls|wrangler|firebase|firebase-tools)$/) return a ~ (o " (pages |versions )?(deploy|destroy|rollback)( |$)")
  if (name == "netlify") return a ~ (o " deploy( .*)? --prod( |$)")
  if (name == "gcloud") return a ~ (o " ((alpha|beta) )?(run|app|functions) deploy( |$)")
  if (name == "aws") return a ~ (o " (ecs update-service|lambda update-function-code|cloudformation deploy|deploy create-deployment)( |$)")
  if (name == "docker") return a !~ / push (localhost|127\.0\.0\.1)[:\/]/ && (a ~ (o " (image )?push( |$)") || a ~ (o " compose( -[^ ]+( [^ -][^ ]*)?)* push( |$)") || a ~ (o " (buildx )?build( .*)? --push( |$)"))
  if (name == "gh") { t = tolower(a); gsub(/ (--ref|-r)[ =][^ ]+/, "", t); return t ~ (o " workflow run ") && t ~ /deploy|release|publish|rollback|(^|[^a-z])prod(uction)?([^a-z]|$)/ && t !~ /dry[-_]?run[ =](true|1)/ }
  return 0
}
function check(d, c, stdin,   k, i, j, x, name, w, args, sub1, r, f, pos, refs, dest, remote, at, all, force) {
  k = K[d, c]; for (i = 1; i <= k; i++) w[i] = W[d, c, i]
  # Words in front of the real command
  for (i = 1; i <= k; i++) {
    if (w[i] ~ /^[A-Za-z_][A-Za-z0-9_]*=/) { if (w[i] ~ /^HUSKY=0/) f = "husky"; continue }
    if (w[i] ~ /^(then|do|else|elif|if|while|until|!|\{|\}|time|command|exec|nohup|env|npx|pnpx|bunx|builtin)$/) continue
    if (base(w[i]) ~ /^(sudo|xargs|doas)$/) { while (w[i + 1] ~ /^-/) { i++; if (w[i] ~ /^(-[unIPLdgh]|--user|--group)$/) i++ } continue }
    if (i > 1 && w[i] ~ /^-/ && w[i - 1] ~ /^(env|npx|pnpx|bunx|command|time|exec)$/) { if (w[i - 1] == "command" && w[i] ~ /^-[vV]/) return; if (w[i] == "-u") i++; continue }
    break
  }
  if (i > k) return
  for (j = 1; i <= k; i++) w[j++] = w[i]
  k = j - 1; name = base(w[1]); if (name == "git" && f == "husky" || name == "export" && textOf(d, c) ~ / HUSKY=0/) say("block", "skipping git hooks"); all = ""; for (i = 2; i <= k; i++) all = all " " w[i]

  # Programs that run another one: look at that one, from the first word that names a command we know.
  if (name ~ /^(docker|docker-compose|podman|kubectl|ssh|timeout|nice|ionice|stdbuf|watch|parallel|coproc|find|npm|pnpm|yarn|bun|poetry|uv|pipenv|dotenv|cross-env|doppler|op|aws-vault|direnv|function|su)$/)
    for (i = 2; i <= k; i++) if (base(w[i]) ~ /^(rm|git|gh|(ba|z|da)?sh|prisma(@.*)?|terraform|tofu|kubectl|helm|helmfile|argocd|terragrunt|pulumi|vercel(@.*)?|netlify(@.*)?|wrangler(@.*)?|firebase(-tools)?(@.*)?|serverless(@.*)?|sls|fly|flyctl|cdk|gcloud|aws|docker|dropdb|rails|rake|cat|cross-env|psql|mysql|mariadb|sqlite3|npm|curl)$/) {
      if (name == "find" && w[i - 1] !~ /^-(exec|execdir|ok|okdir)$/) continue
      if (w[i - 1] ~ /^(compose|image|container|volume|network|workspace|--name|--filter|-w|-n|-c)$/ || name ~ /^(docker|podman)$/ && i == 2 || name ~ /^(npm|pnpm|yarn|bun)$/ && w[i - 1] ~ /^(install|i|add|remove|run)$/) continue
      if (name ~ /^(docker|podman|docker-compose)$/ && w[i] == "rm" && all ~ / --rm / && all !~ / (-v|--volume)[ =]?[.\/~$]|--mount/ && all !~ / compose /) break # a throwaway container
      if (d >= 6) { say("ask", "this command is nested too deeply to check"); return }
      C[d + 1] = 1; K[d + 1, 1] = 0; for (j = i; j <= k; j++) W[d + 1, 1, ++K[d + 1, 1]] = w[j]
      check(d + 1, 1, stdin); break
    }
  sub(/^prisma@.*/, "prisma", name); if (name ~ /^(vercel|netlify|wrangler|firebase|firebase-tools|cdk|serverless|sls)@/) sub(/@.*/, "", name)
  if (name ~ /^(ba|z|da|k)?sh$/) {
    for (i = 2; i <= k; i++) if (w[i] ~ /^-[a-z]*c$/) { nested(w[i + 1], d); return }
    for (i = 2; i <= k && w[i] ~ /^-/ && w[i] !~ /^-[a-z]*s$/; i++);
    if (i > k || w[i] ~ /^-[a-z]*s$/) { gsub(/(^|\n)(echo|printf)( -[a-zA-Z]+)* /, "\n", stdin); nested(stdin, d) }
    return
  }
  if (name == "eval") { nested(all, d); return }
  if (name ~ /^(su|trap)$/) { for (i = 2; i <= k; i++) if (w[i] ~ / /) nested(w[i], d); return }
  if (name == "ssh") { x = 0; for (i = 2; i <= k; i++) { if (w[i] ~ /^-[bcDEeFIiJLlmOopQRSWw]$/) i++; else if (w[i] !~ /^-/) x++ } if (x == 1 || all ~ /(ba|z)?sh -s/) nested(stdin, d) }
  if (name == "ssh") { for (i = 3; i <= k; i++) if (w[i] ~ / /) nested(w[i], d) }

  for (i = 1; i <= k; i++) if (base(w[i]) ~ /^(psql|mysql|mariadb|sqlite3|sqlcmd|cockroach|clickhouse-client|duckdb|bq|snowsql)$/ && (i == 1 || name ~ /^(docker|docker-compose|podman|kubectl|ssh|heroku|fly|flyctl|railway|supabase|compose)$/)) { if (stdin ~ /^(grep|sed|rg|egrep) /) stdin = ""; x = ""; for (j = 1; j <= k; j++) if (w[j] != "--") x = x " " w[j]; sql(x ";" stdin); break }

  if (name == "rm") {
    r = 0; for (i = 2; i <= k; i++) if (w[i] == "--recursive" || w[i] ~ /^-[A-Za-z]*[rR]/) r = 1
    if (r) for (i = 2; i <= k; i++) if (w[i] ~ /^-/) continue; else if (everything(w[i])) { say("block", "destructive rm (" w[i] ")"); return }
      else if (w[i] ~ /^\/(etc|usr|bin|sbin|lib|lib64|boot|System|Library|var\/lib)\// && w[i] !~ /^\/var\/lib\/apt\/lists/) say("ask", "this deletes system files (" w[i] ")")
      else if (w[i] ~ /\/\.git\/?$/ && w[i] !~ /^\/tmp\//) say("ask", "this deletes a repository history")
      else if (w[i] ~ /^\$\(\)(\/\*?)?$/) say("ask", "what this deletes depends on another command")
  }
  if (name ~ /^(cat|less|more|head|tail|bat|batcat|tac|nl|strings|base64|xxd|od|grep|egrep|fgrep|rg|sed|awk|cut|sort|jq)$/) {
    pos = 0; f = name ~ /^(grep|egrep|fgrep|rg|sed|awk|jq)$/
    for (i = 2; i <= k; i++) if (f && w[i] ~ /^(-[A-Za-z]*[ABCmgt]|--arg|--exclude|--include|--glob)$/ && name !~ /^(sed|awk)$/) i += (w[i] == "--arg" ? 2 : 1); else if (w[i] !~ /^-/) { pos++; if (f && pos == 1) continue; if (name ~ /grep$/ && all ~ / (-[a-zA-Z]*[qcl][a-zA-Z]*|--quiet|--count)( |$)/ || name == "sed" && all ~ / -[a-zA-Z]*i/) continue; if (secretFile(w[i])) { say("block", "reading a file with secrets (" w[i] ")"); return } }
  }
  if (name == "diff") for (i = 2; i <= k; i++) if (secretFile(w[i])) { say("block", "reading a file with secrets (" w[i] ")"); return }
  if (name ~ /^(curl|wget|http|https|xh)$/) {
    URL = ""; HOST = "unknown.host"
    for (i = 2; i <= k && URL == ""; i++) if (w[i] ~ /^-([A-Za-z]*[HdFuoXTAebcwm])$|^--(header|data.*|form|user|output|request|post-data|post-file|upload-file|retry|max-time|proxy|referer|user-agent|cookie|connect-timeout|cacert|cert|key)$/) i++; else if (isUrl(w[i]) && w[i] !~ /@[^\/]*:/) URL = w[i]
    for (i = 2; i <= k && URL == ""; i++) if (w[i] ~ /^-([A-Za-z]*[HdFuoXTAebcwm])$|^--(header|data.*|form|user|output|request|post-data|post-file|upload-file|retry|max-time|proxy|referer|user-agent|cookie|connect-timeout|cacert|cert|key)$/) i++; else if (w[i] ~ /^[A-Za-z0-9-]+([.:][A-Za-z0-9-]+)+(\/|$)|^localhost(\/|$)/) URL = w[i]
    if (URL != "") { HOST = URL; sub(/^[A-Za-z]+:\/\//, "", HOST); if (HOST ~ /^\$/) HOST = "unknown.host" }
  }
  if (name ~ /^(curl|wget|http|https|xh)$/ && HOST !~ /^(127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal|[a-z0-9_-]+)([:\/]|$)/) {
    x = " "; r = ""; pos = 0
    for (i = 2; i <= k; i++) {
      if (w[i] ~ /^(-[A-Za-z]*[Hu]|--header|--user)$/) { r = r " " w[++i]; continue }
      if (w[i] ~ /^(-H|--header=|--user=|-u).+/) { r = r " " w[i]; continue }
      if (w[i] ~ /^(-T|--upload-file|--post-file)$/ && secretFile(w[i + 1]) || w[i] ~ /^--(upload-file|post-file)=/ && secretFile(substr(w[i], index(w[i], "=") + 1)) || w[i] ~ /@/ && secretFile(fileOf(w[i]))) pos = 1
      x = x w[i] " "
    }
    f = "\\$\\{?[A-Za-z0-9_]*([Tt][Oo][Kk][Ee][Nn]|SECRET|secret|PASSWORD|password|KEY|key)([^A-Za-z0-9_]|$)"
    # In a path, $key and $JIRA_KEY are ordinary ids; in a query or a body they are not.
    j = URL; sub(/\?.*/, "", j); if (URL != "") { i = index(x, j); x = substr(x, 1, i - 1) substr(x, i + length(j)) }
    if (j ~ /\$\{?[A-Za-z0-9_]*([Tt][Oo][Kk][Ee][Nn]|SECRET|secret|PASSWORD|password|(API|ACCESS|PRIVATE|SECRET)_KEY)([^A-Za-z0-9_]|$)/) pos = 1
    if (pos || x ~ f) say("block", "possible secret exfiltration")
    else if (r ~ f || r ~ /\$\(\)/) say("ask", "this sends a token to another server")
  }
  if (name ~ /^(scp|rsync|nc|ncat|sftp)$/ || name == "aws" && w[2] == "s3" || name == "gh" && w[2] == "gist") for (i = 2; i <= k; i++) if (w[i] ~ /^(-i|-e|--rsh|--exclude|--include|-o|-F)$/) i++; else if (secretFile(w[i])) { say("block", "sending a file with secrets (" w[i] ")"); return }
  if (name == "find" && all ~ / -delete( |$)/ && all !~ / -(i?name|i?path|i?regex|[mac]time|[mac]min|empty|size|newer[a-zA-Z]*|type l)/) {
    x = w[2] ~ /^-/ ? "." : w[2]
    if (everything(x)) say("block", "deleting everything under " x); else if (w[2] ~ /^\$/) say("ask", "what this deletes depends on a variable")
  }

  if (name != "git") for (i = 2; i <= k; i++) if (w[i] == "--help") return
  if (name == "dropdb") say("ask", "this deletes a database")
  if (name == "prisma" && all ~ /migrate reset|--force-reset/) say("ask", "this deletes all data in the database")
  if (name ~ /^(rails|rake|bundle)$/ && all ~ /db:(drop|reset|migrate:reset)( |:|$)/) say("ask", "this deletes the database")
  if (name ~ /^(terraform|tofu)$/ && all ~ /^( -chdir=[^ ]*)? (destroy|apply)( |$)/ && all !~ / --?help/) say("ask", "this changes real infrastructure")
  if (name ~ /^(kubectl|helm)$/ && all ~ /^( -[^ ]+( [^ -][^ ]*)?)* (delete|uninstall)( |$)/ && all !~ /--dry-run/) say("ask", "this removes something from a cluster")
  if (name ~ /^(npm|pnpm|yarn|bun)$/ && all ~ /^( (-r|-w|--filter|--workspace|--prefix|-C|workspace)([ =][^ ]+)?| npm)* publish( |$)/ && all !~ /--dry-run|--help/) say("ask", "this publishes a package")
  if (name == "gh" && (all ~ /^( (-R|--repo)[ =][^ ]+)? pr( (-R|--repo)[ =][^ ]+)? merge/ && all !~ /--help/ || all ~ /\/pulls\/[0-9]+\/merge/)) say("block", "merging is up to a human")
  if (deploys(name, all)) say("ask", "this deploys, publishes or rolls back something people use")
  if (name == "gh" && all ~ /^ (repo delete|release (create|delete))/) say("ask", "this changes the repository for everyone")

  if (name == "cd" && k == 2) { CD = w[2] ~ /\$/ ? "" : (w[2] ~ /^[\/~]/ ? "" : CD) w[2] "/"; BR = MAYBE = "" }
  if (name != "git") return
  at = "."
  for (i = 2; i <= k && w[i] ~ /^-/; i++) {
    if (w[i] == "-c" && tolower(w[i + 1]) ~ /^core\.hookspath=/) say("block", "skipping git hooks")
    if (w[i] == "-C") at = w[i + 1]
    if (w[i] ~ /^(-c|-C|--git-dir|--work-tree|--namespace)$/) i++
  }
  if (w[i + 1] == "--help") return
  sub1 = w[i++]; for (j = 1; i <= k; i++) args[j++] = w[i]; k = j - 1
  for (i = 1; i <= k; i++) if (args[i] ~ /^--no-v[a-z]*$/ && sub1 ~ /^(commit|push|merge|rebase|am|cherry-pick)$/ && args[i - 1] !~ /^(-[A-Za-z]*m|--message)$/) say("block", "skipping git hooks")
  if (sub1 == "commit") for (i = 1; i <= k; i++) {
    if (args[i] == "--") break
    if (args[i] ~ /^-[A-Za-z]+$/) { x = args[i]; match(x, /[mFCctuS]/); if (RSTART) { if (RSTART == length(x) && x !~ /[uS]$/) i++; x = substr(x, 1, RSTART) } if (x ~ /n/) say("block", "skipping git hooks") }
    else if (args[i] ~ /^--(message|file|author|date|template)$/) i++
  }
  if (sub1 ~ /^(checkout|switch)$/ && at == ".") {
    for (i = 1; i <= k && args[i] ~ /^-[^bBcC]+$/ && args[i] != "--"; i++);
    if (args[i] ~ /^-[bBcC]$/) { BR = args[i + 1]; MAYBE = "" }
    else if (sub1 == "switch" && i == k) { BR = args[i]; MAYBE = "" }
    else if (i == k && args[i] !~ /^[-.]/) MAYBE = args[i] # a branch or a file: check it and the current one
  }
  if (at !~ /^[\/~]/) at = CD at
  x = 0; if (sub1 == "push") for (i = 1; i <= k; i++) { if (args[i] ~ /^(-o|--push-option)$/) i++; else if (args[i] ~ /^(-n|--dry-run)$/) x = 1 }
  if (sub1 == "push" && !x) {
    pos = 0; refs = 0; force = 0; f = 0
    for (i = 1; i <= k; i++) {
      x = args[i]
      if (x ~ /^(--force|--force-with-lease.*|-[a-z]*f[a-z]*)$/) force = 1
      if (x ~ /^(--all|--branches|--mirror)$/) { say("block", "pushing every branch"); return }
      if (x == "--tags") f = 1
      if (x ~ /^--repo=/) { sub(/^--repo=/, "", x); if (isUrl(x)) { say("block", "pushing to a URL instead of a known remote"); return } pos = 1; continue }
      if (x ~ /^(-o|--push-option|--receive-pack|--exec)$/) { i++; continue }
      if (x == "--repo") { continue }
      if (x ~ /^-/) continue
      if (++pos == 1) { if (isUrl(x)) { say("block", "pushing to a URL instead of a known remote"); return } continue }
      if (x ~ /^\+/) force = 1
      refs++; dest = x; sub(/^\+/, "", dest); sub(/^.*:/, "", dest); sub(/^(refs\/)?heads\//, "", dest); if (dest == "*") { say("block", "pushing every branch"); return }
      if (dest ~ /^(main|master|release|release\/.*)$/) { say("block", "push to a protected branch (" dest ")"); return }
      if (dest == "HEAD" || dest == "@" || dest ~ /^\$/) goesTo(at)
    }
    if (force) say("block", "force push")
    if (!refs && !f) goesTo(at)
  }
  if (sub1 == "subtree" && args[1] == "push" && args[k] ~ /^(main|master|release|release\/.*)$/) say("block", "push to a protected branch (" args[k] ")")
  if (sub1 == "remote") { for (i = 1; i <= k && args[i] ~ /^-/; i++); if (args[i] ~ /^(add|set-url)$/) say("block", "adding or changing a git remote decides where the code can be sent") }
  if (sub1 == "config") {
    x = ""; for (i = 1; i <= k; i++) { if (args[i] ~ /^--(get|unset|remove|list)/) x = "read"; if (tolower(args[i]) ~ /^(remote\..*\.(push)?url|core\.hookspath)$/) { j = i; if (x == "") x = "key" } }
    if (x == "key" && j < k) {
      if (tolower(args[j]) ~ /^remote/) say("block", "adding or changing a git remote decides where the code can be sent")
      else if (args[j + 1] ~ /^(\/dev\/null)?$/) say("block", "skipping git hooks")
    }
  }
  if (sub1 ~ /^(diff|show)$/) for (i = 1; i <= k; i++) { x = args[i]; sub(/^.*:/, "", x); if (secretFile(x)) { say("block", "reading a file with secrets (" x ")"); return } }
  if (sub1 == "rm" && all ~ / -[a-z]*r/ && all !~ / --cached/) for (i = 1; i <= k; i++) if (args[i] !~ /^-/ && everything(args[i])) say("block", "deleting every file")
  if (sub1 ~ /^(add|stage)$/) for (i = 1; i <= k; i++) if (args[i] !~ /^-/ && secretFile(args[i])) { say("block", "adding a file with secrets (" args[i] ")"); return }
  x = " "; for (i = 1; i <= k; i++) x = x args[i] " "
  if (sub1 == "reset" && x ~ / --hard /) say("ask", "this throws away uncommitted work")
  if (sub1 == "clean" && x ~ / (-[a-z]*f[a-z]*|--force) / && x !~ / (-[a-z]*n[a-z]*|--dry-run) /) say("ask", "this deletes files git does not know")
  if (sub1 ~ /^(checkout|restore)$/ && x ~ / (\.|\.\/|:\/|\*) / && (x !~ / --staged / || x ~ / --worktree /) || sub1 ~ /^(checkout|switch)$/ && x ~ / (-f|--force|--discard-changes) /) say("ask", "this throws away uncommitted work")
  if (sub1 == "branch" && x ~ / (-[a-z]*D[a-z]*|--delete --force|-d -f|-df|-fd) /) say("ask", "this can delete commits that exist nowhere else")
  if (sub1 == "stash" && x ~ /^ (drop|clear) /) say("ask", "this deletes stashed work")
}
{ text = text (NR > 1 ? "\n" : "") $0 }
END { parse(text, 0) }
') || { echo "BLOCKED: Keelson's command guard failed to run (awk). Ask the engineer." >&2; exit 2; }

ask=""
while IFS=$'\t' read -r kind why; do
  case "$kind" in
    block) echo "BLOCKED: $why. Ask the engineer." >&2; exit 2 ;;
    maybe) # `git checkout X` before the push: X is a branch, or a file and the branch stays the same
      name=${why%%|*}; at=${why#*|}
      case "$name" in main | master | release | release/*) now=$name ;; *)
        here=$at; case "$at" in =*) here=. ;; esac
        if (cd "$dir" 2>/dev/null && { git -C "$here" show-ref -q --verify "refs/heads/$name" || git -C "$here" show-ref -q --verify "refs/remotes/origin/$name"; }); then now=$name
        elif [ "$here" != "$at" ]; then now=${at#=}
        else now=$(cd "$dir" 2>/dev/null && git -C "$at" symbolic-ref --short -q HEAD 2>/dev/null); fi ;; esac
      case "$now" in main | master | release | release/*) echo "BLOCKED: push to a protected branch ($now). Ask the engineer." >&2; exit 2 ;; esac ;;
    branch) # a push without a branch name goes to the current one
      case "$why" in =*) now=${why#=} ;; "~"/*) now=$(git -C "$HOME/${why#"~/"}" symbolic-ref --short -q HEAD 2>/dev/null) ;; *) now=$(cd "$dir" 2>/dev/null && git -C "$why" symbolic-ref --short -q HEAD 2>/dev/null) ;; esac
      case "$now" in main | master | release | release/*) echo "BLOCKED: push to a protected branch ($now). Ask the engineer." >&2; exit 2 ;; esac ;;
    ask) ask="$why" ;;
  esac
done <<EOF
$verdict
EOF
[ -n "$ask" ] && printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"Keelson: %s."}}\n' "$ask"
exit 0
