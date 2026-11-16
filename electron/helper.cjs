const { app } = require('electron');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// The in-app helper's brain (src/helper.ts): one headless `claude -p` call
// per request, with every tool disabled and a JSON schema, so all it can do
// is answer with actions for the renderer to carry out. main.cjs passes the
// default Claude account's config dir when one is set, same as new Claude
// windows get.
let claudeBinary = null;
function findClaudeBinary() {
  if (claudeBinary && fs.existsSync(claudeBinary)) return claudeBinary;
  const home = app.getPath('home');
  const candidates = [
    path.join(home, '.local', 'bin', 'claude'),
    path.join(home, '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude'
  ];
  claudeBinary = candidates.find((c) => fs.existsSync(c)) ?? null;
  if (!claudeBinary) {
    // Launched from the Dock, PATH is the bare system one — ask a login
    // shell where the user's `claude` lives instead.
    try {
      const shellPath = process.env.SHELL || '/bin/zsh';
      const out = execFileSync(shellPath, ['-lc', 'command -v claude'], { encoding: 'utf8', timeout: 10000 });
      const found = out.trim().split('\n').pop();
      if (found && fs.existsSync(found)) claudeBinary = found;
    } catch {
      /* not installed */
    }
  }
  return claudeBinary;
}

function askHelper({ systemPrompt, prompt, schema, configDir }) {
  const bin = findClaudeBinary();
  if (!bin) {
    return Promise.resolve({ ok: false, error: 'Claude Code isn\'t installed, so the helper has nothing to think with. Install it from claude.com/claude-code.' });
  }
  const args = [
    '-p',
    prompt,
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(schema),
    '--system-prompt',
    systemPrompt,
    '--model',
    'haiku',
    '--tools',
    '',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence'
  ];
  const env = { ...process.env };
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  const cwd = path.join(app.getPath('userData'), 'helper');
  fs.mkdirSync(cwd, { recursive: true });

  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill(), 90000);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: String(err) });
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const out = JSON.parse(stdout);
        if (out.is_error || !out.structured_output) {
          resolve({ ok: false, error: out.result || out.api_error_status || 'Claude returned no answer.' });
        } else {
          resolve({ ok: true, data: out.structured_output, home: app.getPath('home') });
        }
      } catch {
        resolve({ ok: false, error: (stderr || stdout).trim().slice(0, 400) || 'Claude exited without an answer.' });
      }
    });
  });
}

module.exports = { askHelper };
