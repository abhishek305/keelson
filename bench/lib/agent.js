import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

// Only what an agent needs to run and sign in. Everything else in your shell stays out.
const KEEP = [/^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TERM|TZ|TMPDIR|XDG_\w+)$/, /^(https?|no|all)_proxy$/i, /^(NODE_EXTRA_CA_CERTS|SSL_CERT_\w+|CURL_CA_BUNDLE|PLAYWRIGHT_\w+|npm_config_prefix)$/i,
  /^(ANTHROPIC_\w+|CLAUDE_CONFIG_DIR|CLAUDE_CODE_USE_\w+|CLAUDE_CODE_OAUTH_\w+|CLAUDE_CODE_PROVIDER_\w+|CLAUDE_CODE_REMOTE|CLAUDE_SESSION_INGRESS_TOKEN_FILE)$/];
export function agentEnv(env = process.env) {
  const keep = [...KEEP, ...(env.CLAUDE_CODE_USE_BEDROCK ? [/^AWS_/] : []), ...(env.CLAUDE_CODE_USE_VERTEX ? [/^(GOOGLE_|CLOUD_ML_|VERTEX_)/] : [])];
  return { ...Object.fromEntries(Object.entries(env).filter(([k]) => keep.some((r) => r.test(k)))), GIT_TERMINAL_PROMPT: '0' };
}

/** What test code gets: the same, without anything that can sign in. */
export const testEnv = () => Object.fromEntries(Object.entries(agentEnv()).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_|AWS_|GOOGLE_|CLOUD_ML_|VERTEX_)/.test(k)));

// Agents run in their own process group, so Ctrl-C doesn't reach them by itself.
const live = new Set();
const stopAll = () => { for (const pid of live) try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } };
process.on('exit', stopAll);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

/** One headless turn of Claude Code. Returns its reply, session, cost and tokens. */
export function runTurn({ cwd, prompt, model, session, timeoutMs, transcript, forbidden = () => false }) {
  const args = ['-p', prompt, '--model', model, '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Agent', 'Task', 'TodoWrite',
    '--disallowedTools', 'WebFetch', 'WebSearch', '--setting-sources', 'project', '--strict-mcp-config'];
  // No --max-budget-usd: the agent can see that cap, and it changes how it works.
  if (session) args.push('--resume', session);
  return new Promise((resolve) => {
    const began = Date.now();
    const child = spawn('claude', args, { cwd, env: agentEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    if (child.pid) live.add(child.pid);
    let buffer = '', stderr = '', result = null, timedOut = false;
    const events = { tools: 0, outside: [] };
    const timer = setTimeout(() => { timedOut = true; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 10_000).unref(); }, timeoutMs);
    const kill = (signal) => { try { process.kill(-child.pid, signal); } catch { /* already gone */ } };
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.stdout.on('data', (d) => {
      buffer += d;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        let e;
        try { e = JSON.parse(line); } catch { continue; }
        if (transcript) appendFileSync(transcript, `${line}\n`);
        if (e.type === 'result') result = e;
        for (const c of (e.type === 'assistant' && e.message?.content) || []) {
          if (c.type !== 'tool_use') continue;
          events.tools++;
          // Reading the suite's own files or another run would give the answers away; such a run doesn't count.
          if (forbidden(JSON.stringify(c.input))) events.outside.push(JSON.stringify(c.input).slice(0, 200));
        }
      }
    });
    let settled = false;
    // A server the agent left running can hold the output open, so don't wait for it longer than a moment.
    child.on('exit', (code) => setTimeout(() => finish(code), 3000));
    child.on('close', (code) => finish(code));
    child.on('error', (e) => { stderr = e.message; finish(-1); });
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      live.delete(child.pid);
      kill('SIGKILL'); // whatever is left in the agent's process group
      const usage = Object.entries(result?.modelUsage ?? {}).map(([name, u]) => ({ model: name, input: u.inputTokens + u.cacheCreationInputTokens, cached: u.cacheReadInputTokens, output: u.outputTokens, costUsd: u.costUSD }));
      resolve({
        text: result?.result ?? '', session: result?.session_id, stop: timedOut ? 'timeout' : result?.is_error ? `api error: ${String(result.result ?? result.subtype).slice(0, 200)}` : result?.subtype ?? `exit ${code}: ${stderr.slice(-300)}`,
        ok: !timedOut && result?.subtype === 'success' && !result?.is_error,
        costUsd: result?.total_cost_usd ?? 0, durationMs: Date.now() - began, turns: result?.num_turns ?? 0, subagents: result?.subagent_stats?.spawned ?? 0,
        denied: (result?.permission_denials ?? []).map((d) => `${d.tool_name}: ${JSON.stringify(d.tool_input).slice(0, 160)}`), usage, ...events,
      });
    };
  });
}
