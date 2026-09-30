// Localhost relay for agent armies (see src/army.ts). Agents running inside
// army terminals call the `snugget-army` CLI written below; it POSTs to this
// server, which forwards the request to the renderer (the renderer owns the
// army graph — links, roles, prompt chains) and hands the renderer's answer
// back as plain text.
//
// Why not the OSC-escape trick the prompt-chain scripts use: an agent's
// shell tool captures the command's stdout rather than letting it reach the
// PTY, and armies need a request/response round trip anyway.
//
// Identity: every PTY gets SNUGGET_AGENT_ID=<its terminal session id> in its
// env (main.cjs createTerminalSession), inherited by the agent CLI and its
// shell tool. The per-launch secret baked into the script keeps web pages
// (which can reach 127.0.0.1 too) from driving agents — they can't set the
// custom header without a CORS preflight this server never approves.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ipcMain } = require('electron');

const REQUEST_TIMEOUT_MS = 10000;
const MAX_BODY_BYTES = 256 * 1024;
const OPS = new Set(['whoami', 'peers', 'brief', 'send', 'reply']);

const pending = new Map();
let seq = 0;

ipcMain.on('army:response', (_event, { reqId, ok, text }) => {
  const resolve = pending.get(reqId);
  if (!resolve) return;
  pending.delete(reqId);
  resolve({ ok, text });
});

function askRenderer(getWindow, payload) {
  const win = getWindow();
  if (!win || win.isDestroyed()) return Promise.resolve({ ok: false, text: 'Snugget window is not open.' });
  const reqId = ++seq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(reqId);
      resolve({ ok: false, text: 'Snugget did not answer in time.' });
    }, REQUEST_TIMEOUT_MS);
    pending.set(reqId, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
    win.webContents.send('army:request', { reqId, ...payload });
  });
}

function scriptSource(port, secret, scriptPath) {
  // Plain sh + curl (both always present on macOS) so it runs under any
  // agent's shell tool without node/python/jq.
  return `#!/bin/sh
# Written by Snugget — agent army messaging CLI (see electron/army-bus.cjs).
# Rewritten on every app launch with that launch's port and secret.
URL='http://127.0.0.1:${port}'
AUTH='${secret}'

usage() {
  cat <<'EOF'
snugget-army — talk to the other agents in your Snugget agent army

  snugget-army peers                  agents you are linked to (role, busy/idle, link direction)
  snugget-army send <name|all> <msg>  prompt an agent you command; use - to read msg from stdin
  snugget-army reply [--to <name>] <msg>
                                      answer whoever last messaged you (or <name>)
  snugget-army whoami                 your name, role and links
  snugget-army brief                  your full army instructions
EOF
}

cmd="$1"
[ $# -gt 0 ] && shift
to=''
text=''
system=''
case "$cmd" in
  ''|help|-h|--help) usage; exit 0 ;;
  whoami|peers) ;;
  brief) [ "$1" = "--system" ] && system=1 ;;
  send)
    to="$1"
    [ $# -gt 0 ] && shift
    text="$*"
    ;;
  reply)
    if [ "$1" = "--to" ]; then to="$2"; shift 2; fi
    text="$*"
    ;;
  *) echo "snugget-army: unknown command '$cmd'" >&2; usage >&2; exit 2 ;;
esac

if [ "$text" = "-" ]; then text=$(cat); fi

if [ -z "$SNUGGET_AGENT_ID" ]; then
  echo "snugget-army: this shell is not an agent in a Snugget agent army (SNUGGET_AGENT_ID is unset)" >&2
  exit 1
fi

out=$(curl -sS --max-time 15 -w '\\n%{http_code}' \\
  -H "X-Snugget-Army: $AUTH" \\
  --data-urlencode "agent=$SNUGGET_AGENT_ID" \\
  --data-urlencode "to=$to" \\
  --data-urlencode "text=$text" \\
  --data-urlencode "system=$system" \\
  --data-urlencode "scriptPath=${scriptPath}" \\
  "$URL/v1/$cmd" 2>&1)
status=$?
if [ $status -ne 0 ]; then
  echo "snugget-army: could not reach the Snugget app ($out)." >&2
  echo "Is Snugget running? Sandboxed agents (e.g. Codex) need network access to 127.0.0.1." >&2
  exit 1
fi
code=$(printf '%s\\n' "$out" | tail -n 1)
body=$(printf '%s\\n' "$out" | sed '$d')
printf '%s\\n' "$body"
[ "$code" = "200" ]
`;
}

// Starts the server and (re)writes the CLI into scriptsDir, which is already
// on every Snugget terminal's PATH. Resolves once the script is in place.
function startArmyBus(getWindow, scriptsDir) {
  const secret = crypto.randomBytes(24).toString('hex');
  const scriptPath = path.join(scriptsDir, 'snugget-army');

  const server = http.createServer((req, res) => {
    const reply = (code, text) => {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(text);
    };
    const match = /^\/v1\/([a-z]+)$/.exec(req.url || '');
    if (req.method !== 'POST' || !match || !OPS.has(match[1])) return reply(404, 'Not found');
    if (req.headers['x-snugget-army'] !== secret) return reply(403, 'Forbidden');

    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        reply(413, 'Message too large');
        req.destroy();
      }
    });
    req.on('end', async () => {
      if (res.writableEnded) return;
      const params = new URLSearchParams(body);
      const result = await askRenderer(getWindow, {
        op: match[1],
        agent: params.get('agent') || '',
        to: params.get('to') || undefined,
        text: params.get('text') || undefined,
        system: params.get('system') || undefined,
        scriptPath: params.get('scriptPath') || undefined
      });
      reply(result.ok ? 200 : 400, result.text);
    });
  });

  return new Promise((resolve) => {
    server.on('error', (err) => {
      console.error('army bus failed to start', err);
      resolve(null);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      fs.mkdirSync(scriptsDir, { recursive: true });
      fs.writeFileSync(scriptPath, scriptSource(port, secret, scriptPath), { mode: 0o700 });
      fs.chmodSync(scriptPath, 0o700);
      resolve(server);
    });
  });
}

module.exports = { startArmyBus };
