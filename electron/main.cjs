const { app, BrowserWindow, dialog, ipcMain, shell, Menu, clipboard, session, protocol } = require('electron');
// In dev (electron .), Electron shows its own binary's name ("Electron") in
// the macOS menu bar/dock/system dialogs unless overridden — must be set
// before app.whenReady() to take effect everywhere it's used.
app.setName('Snugget');
const pty = require('node-pty');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

// Started from inside another Claude Code session (e.g. `open` run from its
// shell), Snugget inherits that session's markers, and every Claude started
// in a Snugget terminal would then think it's a sub-session and stop saving
// transcripts. None of these belong to Snugget itself.
const INHERITED_SESSION_ENV = [
  'CLAUDECODE',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'CLAUDE_AGENT_SDK_VERSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_ENABLE_TASKS',
  'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
  'CLAUDE_CODE_EMIT_STARTUP_TIMING',
  'CLAUDE_CODE_STARTUP_FAILURE_RESULTS',
  'CLAUDE_CODE_QUESTION_PREVIEW_FORMAT',
  'ELECTRON_RUN_AS_NODE'
];
for (const key of INHERITED_SESSION_ENV) delete process.env[key];
// A packaged build carries the project's .env in its Resources folder (see
// extraResources in package.json); in dev it's read from the project root.
require('dotenv').config(app.isPackaged ? { path: path.join(process.resourcesPath, '.env') } : undefined);
const googleAuth = require('./google-auth.cjs');
const nativeMirror = require('./native-mirror.cjs');
const { startArmyBus } = require('./army-bus.cjs');
const { askHelper } = require('./helper.cjs');

// The code viewer previews images, PDFs, video and audio straight from disk
// through this scheme (see the handler in app.whenReady) — the renderer is
// served from http://localhost in dev, which can't load file:// URLs. Must be
// registered before the app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: 'snugget-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);

let mainWindow = null;
// Whether the Cmd key is down, from its own key events (see before-input-event).
let cmdHeld = false;
const terminalSessions = new Map();
// The exact WebContents reference Electron hands us at guest creation (see
// web-contents-created below), keyed by id — used instead of re-resolving
// via webContents.fromId() for setDevToolsWebContents, since that appears
// not to reliably bind to the same internal guest state as this reference
// does (this is the same object contents.inspectElement() successfully uses
// for the right-click "Inspect Element" path).
const webviewContentsById = new Map();

function sendTerminalData(id, chunk) {
  if (mainWindow && chunk) {
    mainWindow.webContents.send('terminal:data', { id, chunk: String(chunk) });
  }
}

// Reports the shell's cwd back to the renderer via OSC 7 (the same escape
// sequence Terminal.app/iTerm2 use) after every prompt redraw, so a
// respawned or restored session can be started back where the user left off
// instead of always resetting to home. zsh doesn't emit this by default —
// only Terminal.app/iTerm2 inject it — so it's set up explicitly here, via a
// ZDOTDIR override rather than typing a setup command into the live PTY: the
// latter gets echoed back as visible garbage text since terminal echo is on
// by default for anything the shell receives as input. A ZDOTDIR .zshrc runs
// silently at shell startup instead, and still sources the user's own
// ~/.zshrc first so their normal setup/prompt/aliases are unaffected.
// Bash's PROMPT_COMMAND equivalent is intentionally not added: it'd require
// detecting the shell and rewriting PS1, more invasive for a nice-to-have.
// OSC channel used by the prompt-chain helper scripts (see
// ensurePromptChainScripts below) to report a Claude Code task's outcome
// back to the renderer over the same PTY-output pipe already used for
// everything else — no separate IPC channel needed. 9377 is unassigned in
// the standard OSC registry and unrelated to OSC 7 (cwd), which xterm's own
// handler in Terminal.tsx already intercepts and consumes.
const PROMPT_CHAIN_OSC = 9377;

// Two tiny CLI scripts a running Claude Code instance is instructed (via the
// global ~/.claude/CLAUDE.md, see ensureGlobalClaudeInstructions) to call
// when it finishes a task or hits a question it needs the user to answer.
// Each just prints one OSC-wrapped JSON line — picked up by Terminal.tsx's
// registerOscHandler(PROMPT_CHAIN_OSC, ...) — then exits; all the real logic
// lives in the renderer.
function ensurePromptChainScripts() {
  const dir = path.join(app.getPath('userData'), 'scripts');
  fs.mkdirSync(dir, { recursive: true });

  const scriptFor = (event) =>
    '#!/bin/sh\n' +
    '# Written by Snugget — reports a Claude Code task event back to the app.\n' +
    '# Escapes backslashes/quotes/newlines by hand (no python/jq dependency)\n' +
    '# so this works on a bare-bones shell environment.\n' +
    'esc=$(printf \'%s\' "$*" | sed -e \'s/\\\\/\\\\\\\\/g\' -e \'s/"/\\\\"/g\')\n' +
    'esc=$(printf \'%s\\n\' "$esc" | sed \'$!s/$/\\\\n/\' | tr -d \'\\n\')\n' +
    `printf '\\033]${PROMPT_CHAIN_OSC};{"event":"${event}","text":"%s"}\\033\\\\' "$esc"\n`;

  const completedFile = path.join(dir, 'prompt_task_completed');
  const questionFile = path.join(dir, 'prompt_task_question');
  fs.writeFileSync(completedFile, scriptFor('completed'));
  fs.writeFileSync(questionFile, scriptFor('question'));
  fs.chmodSync(completedFile, 0o755);
  fs.chmodSync(questionFile, 0o755);
  return dir;
}

// Claude Code reads ~/.claude/CLAUDE.md as global, cross-project instructions
// automatically — appending here (once, idempotently) is all that's needed
// to make every Claude Code session, in any project, call the prompt-chain
// scripts; no per-spawn flag required.
function ensureGlobalClaudeInstructions(scriptsDir) {
  const claudeDir = path.join(app.getPath('home'), '.claude');
  const mdFile = path.join(claudeDir, 'CLAUDE.md');
  const marker = '<!-- snugget:prompt-chain -->';
  const block =
    `${marker}\n` +
    '## Snugget prompt chain integration\n' +
    'This session may be running inside the Snugget Canvas app, which can queue up ' +
    'follow-up prompts for you. To integrate with it:\n' +
    `- When you finish implementing what was asked (the task is done, not just a sub-step), run: ` +
    `\`${path.join(scriptsDir, 'prompt_task_completed')} "<one-line summary of what you did>"\`\n` +
    `- If you get blocked and need the user to answer a question or make a decision before continuing, run: ` +
    `\`${path.join(scriptsDir, 'prompt_task_question')} "<your question>"\`\n` +
    '- Only call one of these, at most once per pause, right before you stop and hand control back.\n' +
    `<!-- /snugget:prompt-chain -->\n`;

  try {
    fs.mkdirSync(claudeDir, { recursive: true });
    const existing = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, 'utf8') : '';
    if (existing.includes(marker)) return;
    const next = existing.length > 0 ? `${existing.replace(/\s*$/, '')}\n\n${block}` : block;
    fs.writeFileSync(mdFile, next);
  } catch {
    /* best-effort — a missing/unwritable ~/.claude just means no auto-chain */
  }
}

function ensureOsc7ZdotDir(scriptsDir) {
  const dir = path.join(app.getPath('userData'), 'zsh-osc7');
  const rcFile = path.join(dir, '.zshrc');
  const rcContents =
    '[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc"\n' +
    '__snugget_osc7() { printf "\\033]7;file://%s%s\\033\\\\" "$HOSTNAME" "$PWD"; }\n' +
    'autoload -Uz add-zsh-hook 2>/dev/null && add-zsh-hook precmd __snugget_osc7\n' +
    `export PATH="${scriptsDir}:$PATH"\n`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(rcFile, rcContents);
  return dir;
}

// Isolates a registered Claude account's login/config away from the default
// ~/.claude (and from every other account) via Claude Code's own
// CLAUDE_CONFIG_DIR env var. The renderer only ever holds/generates the
// opaque `accountId` (same as any other id in this app) — it never needs to
// know this real path, which lives entirely on this side of the IPC
// boundary, same spirit as ensurePromptChainScripts' userData-relative dir.
function claudeAccountConfigDir(accountId) {
  return path.join(app.getPath('userData'), 'claude-accounts', accountId);
}

function createTerminalSession(cols, rows, cwd, accountId) {
  const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const shellPath = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  const startDir = cwd && fs.existsSync(cwd) ? cwd : app.getPath('home');
  const isZsh = shellPath.endsWith('/zsh');
  const scriptsDir = ensurePromptChainScripts();
  ensureGlobalClaudeInstructions(scriptsDir);
  const env = isZsh
    ? { ...process.env, ZDOTDIR: ensureOsc7ZdotDir(scriptsDir) }
    : { ...process.env, PATH: `${scriptsDir}:${process.env.PATH || ''}` };
  // Identifies this PTY to the agent-army relay (army-bus.cjs) when an agent
  // running in it calls `snugget-army`.
  env.SNUGGET_AGENT_ID = id;
  if (accountId) {
    const configDir = claudeAccountConfigDir(accountId);
    fs.mkdirSync(configDir, { recursive: true });
    env.CLAUDE_CONFIG_DIR = configDir;
  }
  const ptyProcess = pty.spawn(shellPath, ['-i'], {
    name: 'xterm-256color',
    cols: cols || 80,
    rows: rows || 24,
    cwd: startDir,
    env
  });

  terminalSessions.set(id, ptyProcess);
  ptyProcess.onData((chunk) => sendTerminalData(id, chunk));
  ptyProcess.onExit(({ exitCode }) => {
    terminalSessions.delete(id);
    sendTerminalData(id, `\r\n[process exited: ${exitCode}]\r\n`);
    if (mainWindow) mainWindow.webContents.send('terminal:exit', { id, exitCode });
  });

  return { id, output: '' };
}

function destroyTerminalSession(id) {
  const ptyProcess = terminalSessions.get(id);
  if (!ptyProcess) return;
  terminalSessions.delete(id);
  try {
    ptyProcess.kill();
  } catch {
    /* ignore */
  }
}

function resizeTerminalSession(id, cols, rows) {
  const ptyProcess = terminalSessions.get(id);
  if (!ptyProcess || !cols || !rows) return;
  // resize() still signals SIGWINCH even when the size is unchanged, which
  // makes shells/TUIs that redraw their last screen on that signal re-emit
  // output the idle-scanner (Terminal.tsx) can mistake for fresh activity —
  // skip the no-op case at the source too, not just in the renderer.
  if (ptyProcess.cols === cols && ptyProcess.rows === rows) return;
  try {
    ptyProcess.resize(cols, rows);
  } catch {
    /* ignore, e.g. process already exited */
  }
}

const stateFile = () => path.join(app.getPath('userData'), 'snugget-state.json');

// Guest <webview> pages (partition "persist:apps") keep their logins in a
// session separate from the main window's own — and Chromium's cookie/
// storage databases are written through a WAL that's normally checkpointed
// to disk on a timer or on that session's own clean shutdown, neither of
// which is guaranteed by the time this process actually exits. Flushing
// explicitly and waiting for it is what guarantees a sign-in made shortly
// before quitting survives a restart; see where this is called from below
// for why it has to happen before the window (and its webviews) are closed,
// not just before the app quits.
let flushed = false;
async function flushAppsSession() {
  if (flushed) return;
  flushed = true;
  try {
    const appsSession = session.fromPartition('persist:apps');
    await appsSession.cookies.flushStore();
    await appsSession.flushStorageData();
  } catch (err) {
    console.error('Failed to flush webview session:', err);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1520,
    height: 960,
    minWidth: 900,
    minHeight: 600,
    title: 'Snugget Canvas',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: '#101113',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      webviewTag: true,
      // Chromium's built-in PDF viewer, for PDFs opened in the code viewer.
      plugins: true,
      additionalArguments: [
        '--snugget-webview-preload=file://' + path.join(__dirname, 'webview-preload.cjs')
      ]
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // "Save Image As…" (see the webview context menu below) triggers a
  // download that would otherwise save silently to ~/Downloads — route it
  // through the native Save dialog instead, like a real browser would.
  session.fromPartition('persist:apps').on('will-download', (_event, item) => {
    item.saveAs();
  });
  installGoogleRequestBlock('persist:apps');

  // The window's own 'close' — e.g. clicking the traffic-light close button —
  // destroys this window and every <webview> inside it right away, which can
  // race ahead of 'before-quit' below and tear down the very session being
  // flushed. Holding the close here until the flush finishes (then calling
  // close() again, which now proceeds since `flushed` is already true) is
  // what makes a login made moments before closing actually stick, not just
  // one made moments before quitting via the app menu/Cmd+Q.
  mainWindow.on('close', (event) => {
    if (flushed) return;
    event.preventDefault();
    flushAppsSession().then(() => mainWindow?.close());
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Google rejects sign-in ("This browser or app may not be secure") from any
// embedded/automated browser context, including our webviews — there's no
// legitimate way to make an embedded webview pass that check, so instead any
// navigation into Google's account/sign-in flow is bounced out to the user's
// real, trusted default browser, where it can actually complete.
function isGoogleAccountsUrl(url) {
  try {
    return new URL(url).hostname === 'accounts.google.com';
  } catch {
    return false;
  }
}

// will-navigate/will-redirect/setWindowOpenHandler below all run AFTER
// Chromium has already decided to make the request — for a third-party site
// (e.g. ChatGPT) linking into Google OAuth via window.open(), the request to
// accounts.google.com can already be in flight, carrying the webview's own
// session/cookies and its spoofed desktop Chrome user agent (CHROME_UA —
// see apps.ts), by the time any of those handlers fire. Google's embedded-
// browser detection runs server-side on that very first request, so simply
// bouncing the eventual accounts.google.com URL out to the real browser
// afterward doesn't help — the sign-in gets rejected there too, because
// Google already flagged the session/state as having started from a
// disallowed context (real-world symptom: "Couldn't sign you in — this
// browser or app may not be secure" showing up even in the user's actual
// default browser).
//
// webRequest.onBeforeRequest runs at the network layer, strictly before any
// request for a matching URL is sent — cancelling it here means Google never
// sees a single byte from the embedded webview context at all; the user's
// real browser opens completely fresh from the dedicated login button/link.
function installGoogleRequestBlock(partition) {
  const appsSession = session.fromPartition(partition);
  const openedRecently = new Set();
  appsSession.webRequest.onBeforeRequest(
    { urls: ['https://accounts.google.com/*'] },
    (details, callback) => {
      // Only ever intercept an actual navigation (a top-level page or a
      // window.open()/iframe-style sub-frame load) into accounts.google.com
      // — some sites make silent background xhr/fetch calls there (e.g. a
      // session-status probe) that aren't a sign-in attempt at all and
      // shouldn't pop the user's real browser open.
      if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') {
        callback({});
        return;
      }
      // De-dupe: Chromium can re-issue a blocked navigation's request (e.g.
      // the popup and its initial redirect hop can both match) — only
      // actually open the external browser once per distinct URL in a short
      // window, so the user doesn't get two browser windows for one click.
      if (!openedRecently.has(details.url)) {
        openedRecently.add(details.url);
        setTimeout(() => openedRecently.delete(details.url), 4000);
        console.log('[google-bounce] onBeforeRequest blocking + opening externally:', details.url);
        shell.openExternal(details.url);
      }
      callback({ cancel: true });
    }
  );
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return;

  webviewContentsById.set(contents.id, contents);
  contents.once('destroyed', () => webviewContentsById.delete(contents.id));

  // target=_blank / window.open inside a canvas window becomes a new canvas
  // window — except a Google sign-in popup, which goes to the real browser.
  contents.setWindowOpenHandler(({ url }) => {
    if (isGoogleAccountsUrl(url)) {
      console.log('[google-bounce] setWindowOpenHandler bouncing to real browser:', url);
      shell.openExternal(url);
      return { action: 'deny' };
    }
    if (mainWindow && (url.startsWith('http://') || url.startsWith('https://'))) {
      mainWindow.webContents.send('open-url', url);
    }
    return { action: 'deny' };
  });

  // Same redirect for a same-tab navigation into Google sign-in, covering
  // both a direct link/JS navigation (will-navigate) and a site's own
  // "/oauth/authorize"-style endpoint server-redirecting into it (will-redirect).
  let bounced = false;
  const bounceGoogleSignIn = (event, url) => {
    if (!isGoogleAccountsUrl(url) || bounced) return;
    bounced = true;
    console.log('[google-bounce]', event.type, 'bouncing to real browser:', url);
    event.preventDefault();
    shell.openExternal(url);
  };
  contents.on('will-navigate', bounceGoogleSignIn);
  contents.on('will-redirect', bounceGoogleSignIn);
  // Backstop: if some redirect chain still lands on accounts.google.com
  // despite the above (e.g. a hop will-navigate/will-redirect doesn't cover),
  // catch it right after load instead of leaving a dead-end "blocked" page
  // sitting in the canvas with no way forward.
  contents.on('did-navigate', (_event, url) => {
    if (!isGoogleAccountsUrl(url) || bounced) return;
    bounced = true;
    console.log('[google-bounce] did-navigate backstop bouncing to real browser:', url);
    shell.openExternal(url);
  });

  // Canvas zoom/delete shortcuts must work even while a guest app has keyboard focus
  contents.on('before-input-event', (event, input) => {
    // Same Safari quirk as keybindings.ts: Escape can arrive without meta
    // while Cmd is held, so track the Cmd key's own events.
    if (input.key === 'Meta') cmdHeld = input.type === 'keyDown';
    if (input.type !== 'keyDown') return;
    if ((input.meta || input.control) && ['=', '+', '-', '0'].includes(input.key)) {
      event.preventDefault();
      if (mainWindow) mainWindow.webContents.send('hotkey', { key: input.key });
      return;
    }
    if (input.shift && ['Backspace', 'Delete'].includes(input.key)) {
      event.preventDefault();
      if (mainWindow) mainWindow.webContents.send('hotkey', { key: input.key, shift: true });
      return;
    }
    if ((input.meta || cmdHeld) && input.key === 'Escape') {
      event.preventDefault();
      if (mainWindow) mainWindow.webContents.send('hotkey', { key: 'Escape', meta: true });
      return;
    }
    // Default sidebar toggle (Cmd+\\) and helper (Cmd+J); rebound combos
    // aren't mirrored here.
    if (input.meta && (input.key === '\\' || input.key.toLowerCase() === 'j')) {
      event.preventDefault();
      if (mainWindow) mainWindow.webContents.send('hotkey', { key: input.key.toLowerCase(), meta: true });
    }
  });

  // <webview> has no default right-click menu (unlike a real browser tab) —
  // build one covering the same cases a real browser's does: images, links,
  // text selection/editing, and a plain-page fallback.
  contents.on('context-menu', (_event, params) => {
    const template = [];

    if (params.mediaType === 'image') {
      template.push(
        { label: 'Copy Image', click: () => contents.copyImageAt(params.x, params.y) },
        { label: 'Copy Image Address', click: () => clipboard.writeText(params.srcURL) },
        { label: 'Save Image As…', click: () => contents.downloadURL(params.srcURL) }
      );
    }

    if (params.linkURL) {
      if (template.length) template.push({ type: 'separator' });
      template.push(
        { label: 'Open Link in Browser', click: () => shell.openExternal(params.linkURL) },
        { label: 'Copy Link Address', click: () => clipboard.writeText(params.linkURL) }
      );
    }

    if (params.isEditable) {
      if (template.length) template.push({ type: 'separator' });
      template.push(
        { label: 'Cut', role: 'cut', enabled: params.editFlags.canCut },
        { label: 'Copy', role: 'copy', enabled: params.editFlags.canCopy },
        { label: 'Paste', role: 'paste', enabled: params.editFlags.canPaste },
        { label: 'Select All', role: 'selectAll', enabled: params.editFlags.canSelectAll }
      );
    } else if (params.selectionText) {
      if (template.length) template.push({ type: 'separator' });
      template.push({ label: 'Copy', role: 'copy' });
    }

    // Plain right-click on the page itself — no image, link, or selection.
    if (!template.length) {
      template.push(
        { label: 'Back', click: () => contents.goBack(), enabled: contents.canGoBack() },
        { label: 'Forward', click: () => contents.goForward(), enabled: contents.canGoForward() },
        { label: 'Reload', click: () => contents.reload() },
        { type: 'separator' },
        { label: 'Copy Page URL', click: () => clipboard.writeText(contents.getURL()) }
      );
    }

    template.push(
      { type: 'separator' },
      { label: 'Inspect Element', click: () => contents.inspectElement(params.x, params.y) }
    );

    Menu.buildFromTemplate(template).popup();
  });
});

ipcMain.handle('state:load', () => {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return null;
  }
});

ipcMain.handle('sys:memory', () => {
  const mem = process.getSystemMemoryInfo();
  const appBytes = app
    .getAppMetrics()
    .reduce((sum, p) => sum + (p.memory ? p.memory.workingSetSize : 0), 0) * 1024;
  return { totalKB: mem.total, freeKB: mem.free, appBytes };
});

ipcMain.handle('open-external', (_event, url) => {
  if (typeof url !== 'string' || url.trim() === '') return false;
  return shell.openExternal(url);
});

// Background image picker. Returns the chosen image as a data URL (same as
// window images), so it lives in the saved state with no extra file handling.
ipcMain.handle('fs:choose-image', async () => {
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const options = {
    title: 'Choose a background image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
  };
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || result.filePaths.length === 0) return null;
  const file = result.filePaths[0];
  const size = fs.statSync(file).size;
  if (size > 15 * 1024 * 1024) throw new Error('That image is larger than 15 MB.');
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
});

// Folder picker for "which folder" prompts (Claude/OpenCode/code viewer/army
// agents). Opens the native macOS Open dialog as a sheet on the main window,
// so the user picks a folder in Finder and clicks Open. Resolves to the chosen
// path, or null if the dialog was cancelled.
ipcMain.handle('fs:choose-dir', async (_event, startDir) => {
  const options = {
    title: 'Choose a folder',
    buttonLabel: 'Open',
    properties: ['openDirectory', 'createDirectory']
  };
  if (typeof startDir === 'string' && startDir.trim() && fs.existsSync(startDir)) {
    options.defaultPath = startDir;
  }
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
});

// Backs the code viewer's file tree (CodeViewer.tsx). Lists both files and
// directories for one folder at a time (folder choice itself goes through
// the native dialog in fs:choose-dir above); the tree
// expands lazily node-by-node rather than walking the whole project up
// front, so it stays cheap in a large repo and never touches node_modules
// unless the user actually opens it.
const CODE_VIEWER_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.turbo']);
ipcMain.handle('fs:read-dir', (_event, dirPath) => {
  let entries = [];
  try {
    entries = fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.') || entry.name === '.env')
      .filter((entry) => !(entry.isDirectory() && CODE_VIEWER_SKIP_DIRS.has(entry.name)))
      .map((entry) => ({
        name: entry.name,
        path: path.join(dirPath, entry.name),
        isDir: entry.isDirectory()
      }))
      .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  } catch (err) {
    return { path: dirPath, entries: [], error: String(err?.message || err) };
  }
  return { path: dirPath, entries };
});

// 4MB is comfortably past any real source file and keeps a huge binary
// accidentally opened in the viewer from freezing the renderer on a giant
// string.
const CODE_VIEWER_MAX_BYTES = 4 * 1024 * 1024;
ipcMain.handle('fs:read-file', (_event, filePath) => {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { path: filePath, error: 'Not a file' };
    if (stat.size > CODE_VIEWER_MAX_BYTES) {
      return { path: filePath, error: `File is too large to open (${Math.round(stat.size / 1024 / 1024)}MB)` };
    }
    const buf = fs.readFileSync(filePath);
    // Cheap binary sniff: a NUL byte in the first 8KB is not valid UTF-8 text
    // — better to say so than to render a garbled editor full of replacement
    // characters the user might then save back over the real file.
    if (buf.subarray(0, 8192).includes(0)) {
      return { path: filePath, error: 'Binary file — cannot display as text' };
    }
    return { path: filePath, content: buf.toString('utf8') };
  } catch (err) {
    return { path: filePath, error: String(err?.message || err) };
  }
});

// Serves snugget-file://local/<path> for the code viewer's media previews.
// Limited to media types so the scheme can't be used to read arbitrary files,
// and honours Range requests — <video> needs them to seek, and Chromium won't
// play some formats (e.g. .mov) at all without them.
const MEDIA_MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac'
};

async function handleMediaFileRequest(request) {
  const filePath = decodeURIComponent(new URL(request.url).pathname);
  const mime = MEDIA_MIME_BY_EXT[path.extname(filePath).slice(1).toLowerCase()];
  if (!mime) return new Response('Unsupported file type', { status: 403 });
  let size;
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return new Response('Not a file', { status: 404 });
    size = stat.size;
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const headers = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (range && (range[1] || range[2])) {
    // "bytes=-N" means the last N bytes.
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    }
    const body = Readable.toWeb(fs.createReadStream(filePath, { start, end }));
    return new Response(body, {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) }
    });
  }
  const body = size === 0 ? null : Readable.toWeb(fs.createReadStream(filePath));
  return new Response(body, { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
}

ipcMain.handle('fs:write-file', (_event, { path: filePath, content }) => {
  try {
    fs.writeFileSync(filePath, content, 'utf8');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('google:signin', async () => {
  try {
    return await googleAuth.signIn();
  } catch (err) {
    return { connected: false, error: err.message };
  }
});

ipcMain.handle('google:status', () => googleAuth.getStatus());

ipcMain.handle('google:signout', () => googleAuth.signOut());

ipcMain.handle('terminal:create', (_event, payload) =>
  createTerminalSession(payload?.cols, payload?.rows, payload?.cwd, payload?.accountId)
);

ipcMain.on('terminal:input', (_event, payload) => {
  const ptyProcess = terminalSessions.get(payload.id);
  if (!ptyProcess) return;
  ptyProcess.write(String(payload.input ?? ''));
});

ipcMain.on('terminal:resize', (_event, payload) => {
  resizeTerminalSession(payload.id, payload.cols, payload.rows);
});

ipcMain.handle('helper:ask', (_event, { accountId, ...request }) =>
  askHelper({ ...request, configDir: accountId ? claudeAccountConfigDir(accountId) : undefined })
);

ipcMain.handle('terminal:destroy', (_event, id) => {
  destroyTerminalSession(id);
});

ipcMain.handle('native:open', (_event, { windowId, app: appKey }) =>
  nativeMirror.open(windowId, appKey, (channel, payload) => {
    if (mainWindow) mainWindow.webContents.send(channel, payload);
  })
);

ipcMain.handle('native:close', (_event, windowId) => {
  nativeMirror.close(windowId);
});

// A custom, in-canvas inspector (DevToolsView.tsx) driven by the Chrome
// DevTools Protocol directly via contents.debugger, rather than Electron's
// setDevToolsWebContents — which never actually renders into a <webview>
// host despite reporting success (confirmed across two Electron majors and
// a real-OS-window overlay attempt; see git history on this block). CDP
// messages are forwarded to the renderer verbatim; the renderer owns all UI.
const debuggerSessions = new Map(); // nodeId -> WebContents

ipcMain.handle('debugger:attach', (_event, { nodeId, targetId }) => {
  const target = webviewContentsById.get(targetId);
  if (!target || target.isDestroyed()) return false;

  const existing = debuggerSessions.get(nodeId);
  if (existing && !existing.isDestroyed() && existing.debugger.isAttached()) return true;

  try {
    if (!target.debugger.isAttached()) target.debugger.attach();
  } catch (err) {
    console.error('[debugger:attach] failed:', err);
    return false;
  }

  const forward = (_e, method, params) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('debugger:event', { nodeId, method, params });
    }
  };
  target.debugger.on('message', forward);
  target.debugger.once('detach', (_e, reason) => {
    debuggerSessions.delete(nodeId);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('debugger:event', { nodeId, method: '__detached', params: { reason } });
    }
  });
  target.once('destroyed', () => {
    debuggerSessions.delete(nodeId);
  });

  debuggerSessions.set(nodeId, target);
  return true;
});

ipcMain.handle('debugger:sendCommand', async (_event, { nodeId, method, params }) => {
  const target = debuggerSessions.get(nodeId);
  if (!target || target.isDestroyed() || !target.debugger.isAttached()) {
    throw new Error('debugger not attached');
  }
  return target.debugger.sendCommand(method, params);
});

ipcMain.handle('debugger:detach', (_event, { nodeId }) => {
  const target = debuggerSessions.get(nodeId);
  debuggerSessions.delete(nodeId);
  if (!target || target.isDestroyed()) return;
  try {
    if (target.debugger.isAttached()) target.debugger.detach();
  } catch {
    /* already detached */
  }
});

ipcMain.on('state:save', (_event, state) => {
  try {
    fs.writeFileSync(stateFile(), JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('Failed to save state:', err);
  }
});

app.whenReady().then(() => {
  protocol.handle('snugget-file', handleMediaFileRequest);
  startArmyBus(() => mainWindow, ensurePromptChainScripts());
  createWindow();

  // Belt-and-suspenders alongside the close/quit flushes above: periodically
  // checkpoints the webview partition's cookie/storage WAL to disk while the
  // app is running, so a crash or force-quit (which neither of those can
  // catch) still only risks losing the last few minutes of new logins rather
  // than everything since the last clean close.
  setInterval(() => {
    session.fromPartition('persist:apps').cookies.flushStore().catch(() => {});
  }, 5 * 60 * 1000);
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

// Backstop for a quit that doesn't go through mainWindow's own 'close' handler
// above (e.g. Cmd+Q / the app menu's Quit while a window is still open fires
// 'close' first and is already covered, but this also catches the case where
// before-quit is reached with no window at all). Shares the same flushed
// flag, so this is a no-op once the window-close path has already done it.
app.on('before-quit', async (event) => {
  nativeMirror.closeAll();
  for (const target of debuggerSessions.values()) {
    try {
      if (!target.isDestroyed() && target.debugger.isAttached()) target.debugger.detach();
    } catch {
      /* already gone */
    }
  }
  debuggerSessions.clear();

  if (flushed) return;
  event.preventDefault();
  await flushAppsSession();
  app.quit();
});
