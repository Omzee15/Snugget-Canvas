import { snugget } from './bridge';
import { canvasController } from './canvasController';
import type { GridLayout } from './gridLayouts';
import { activeDesk, uid, useStore } from './store';
import type { NativeAppKind, WindowNode } from './types';

// A standard Chrome UA avoids "unsupported browser" walls on many sites.
// Kept roughly current — some sites (notably Google's sign-in security
// check, "this browser or app may not be secure") reject requests reporting
// a suspiciously old Chrome version, since that's a strong signal of a
// scraper/bot that never updates its spoofed UA string. Matches the Chrome
// major version actually installed on this Mac as of 2026-10; bump when it
// drifts far enough to start tripping that check again.
export const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';

export interface AppPreset {
  name: string;
  url: string;
}

// Default size for a newly opened website window (new window, favorites,
// bookmarks, presets, typed URLs) — matches a MacBook Pro 16" display's
// aspect ratio (3456x2234 native, ~1.547:1), scaled to a reasonable canvas
// footprint rather than that panel's actual point size.
export const WEB_WINDOW_W = 1040;
export const WEB_WINDOW_H = 672;

export const PRESETS: AppPreset[] = [
  { name: 'Gmail', url: 'https://mail.google.com' },
  { name: 'Google Calendar', url: 'https://calendar.google.com' },
  { name: 'Google Docs', url: 'https://docs.google.com' },
  { name: 'Notion', url: 'https://www.notion.so' },
  { name: 'GitHub', url: 'https://github.com' },
  { name: 'YouTube', url: 'https://www.youtube.com' },
  { name: 'ChatGPT', url: 'https://chatgpt.com' },
  { name: 'Claude Web', url: 'https://claude.ai' },
  { name: 'Spotify', url: 'https://open.spotify.com' }
];

// Local dev servers are typed without a scheme (localhost:3000, 127.0.0.1:8080,
// 192.168.1.5:3000) and speak plain HTTP, so these get http:// instead of https://.
const LOCAL_HOST_RE =
  /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|[\w-]+\.local)(?::\d{1,5})?(?=[/?#]|$)/i;

export function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  if (LOCAL_HOST_RE.test(trimmed)) return `http://${trimmed}`;
  if (trimmed.includes('.') && !trimmed.includes(' ')) return `https://${trimmed}`;
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

export function titleForUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function openApp(url: string, worldPos?: { x: number; y: number }, replaceId?: string) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const w = WEB_WINDOW_W;
  const h = WEB_WINDOW_H;
  const cascade = worldPos ? 0 : (desk.windows.length % 6) * 36;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'web',
    url,
    title: titleForUrl(url),
    favicon: null,
    x: Math.round(center.x - w / 2 + cascade),
    y: Math.round(center.y - h / 2 + cascade),
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  s.addWindow(desk.id, node, replaceId);
}

// Several sites at once (the Snugget helper), tiled in a grid around the
// screen centre rather than cascading on top of each other — optionally
// collected into one named group.
export function openWebsites(urls: string[], groupName?: string) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk || urls.length === 0) return;

  const gap = 48;
  const cols = Math.min(urls.length, 3);
  const rows = Math.ceil(urls.length / cols);
  const center = canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const originX = center.x - (cols * WEB_WINDOW_W + (cols - 1) * gap) / 2;
  const originY = center.y - (rows * WEB_WINDOW_H + (rows - 1) * gap) / 2;
  const baseZ = Math.max(0, ...desk.windows.map((win) => win.z)) + 1;
  const groupId = groupName ? uid() : null;

  const nodes: Omit<WindowNode, 'sidebarOrder'>[] = urls.map((raw, i) => {
    const url = normalizeUrl(raw);
    return {
      id: uid(),
      kind: 'web',
      url,
      title: titleForUrl(url),
      favicon: null,
      x: Math.round(originX + (i % cols) * (WEB_WINDOW_W + gap)),
      y: Math.round(originY + Math.floor(i / cols) * (WEB_WINDOW_H + gap)),
      w: WEB_WINDOW_W,
      h: WEB_WINDOW_H,
      z: baseZ + i,
      groupId
    };
  });
  if (groupId && groupName) s.addWindowGroup(desk.id, groupId, groupName, nodes);
  else nodes.forEach((node) => s.addWindow(desk.id, node));
}

export function openBlankPage(worldPos?: { x: number; y: number }, replaceId?: string) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const w = WEB_WINDOW_W;
  const h = WEB_WINDOW_H;
  const cascade = worldPos ? 0 : (desk.windows.length % 6) * 36;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'blank',
    url: '',
    title: 'Blank page',
    favicon: null,
    x: Math.round(center.x - w / 2 + cascade),
    y: Math.round(center.y - h / 2 + cascade),
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  s.addWindow(desk.id, node, replaceId);
}

// Fixed visual gap (world units) left between adjacent windows in a created
// group, so the tiling doesn't look like one seamless slab — half of this
// is inset from every edge of each fractional cell.
const WINDOW_GROUP_GAP = 16;

// Fixed "desktop" footprint a window group tiles into — a constant size (not
// dependent on the current zoom/viewport) so a group always comes out the
// same real size on the canvas regardless of how zoomed in/out the user
// happens to be when they create it, matching how a single new window
// (WEB_WINDOW_W/H) is always the same fixed size too. Scaled up from a
// single window's footprint since a group needs room for several windows.
const WINDOW_GROUP_W = WEB_WINDOW_W * 2;
const WINDOW_GROUP_H = WEB_WINDOW_H * 2;

// Creates a full "desktop" of empty placeholder slots tiling the given grid
// layout into a fixed-size area (see WINDOW_GROUP_W/H) centered on the
// canvas. Slots start as `kind: 'empty'` (a dashed outline + "Choose what to
// open" prompt, see AppWindow.tsx) rather than live windows — nothing loads
// until the user clicks a slot and picks an app from the palette (see
// openPaletteForWindow in store.ts), which fills that slot in place via
// addWindow's replaceId. All slots land in one new Group (see addWindowGroup
// in store.ts) so they show up together in the sidebar, same as manually
// multi-selecting windows and grouping them.
export function createWindowGroup(layout: GridLayout, worldPos?: { x: number; y: number }) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const size = { w: WINDOW_GROUP_W, h: WINDOW_GROUP_H };
  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const originX = center.x - size.w / 2;
  const originY = center.y - size.h / 2;
  const groupId = uid();
  const baseZ = Math.max(0, ...desk.windows.map((win) => win.z));
  const halfGap = WINDOW_GROUP_GAP / 2;

  const nodes: Omit<WindowNode, 'sidebarOrder'>[] = layout.cells.map((cell, i) => {
    const cellX = originX + cell.x * size.w;
    const cellY = originY + cell.y * size.h;
    const cellW = cell.w * size.w;
    const cellH = cell.h * size.h;
    // Inset every edge by half the gap so two adjacent cells end up
    // WINDOW_GROUP_GAP apart — an edge cell's outer border (against the
    // group's own bounding box, not a neighbor) gets the same inset rather
    // than being flush, which keeps every window a uniform size.
    return {
      id: uid(),
      kind: 'empty',
      url: '',
      title: '',
      favicon: null,
      x: Math.round(cellX + halfGap),
      y: Math.round(cellY + halfGap),
      w: Math.round(cellW - WINDOW_GROUP_GAP),
      h: Math.round(cellH - WINDOW_GROUP_GAP),
      z: baseZ + 1 + i,
      groupId
    };
  });

  s.addWindowGroup(desk.id, groupId, `Group ${desk.groups.length + 1}`, nodes);
}

export function openInNativeBrowser(url: string) {
  const nextUrl = url.trim();
  if (!nextUrl) return;
  snugget.openExternal(nextUrl);
}

function openTerminal(
  title: string,
  initialCommand: string | null,
  worldPos?: { x: number; y: number },
  pendingCwd?: boolean,
  isClaude?: boolean,
  claudeAccountId?: string,
  replaceId?: string,
  agentKind?: WindowNode['agentKind'],
  // Pre-set starting directory — when given (and pendingCwd is falsy), the
  // PTY starts here directly instead of showing ClaudeDirPicker. Used by the
  // code viewer's Claude/Terminal titlebar buttons (openGroupedFromCodeViewer
  // below), which already know the exact folder to start in.
  cwd?: string
): string | null {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return null;

  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const w = 1000;
  const h = 700;
  const cascade = worldPos ? 0 : (desk.windows.length % 6) * 36;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'terminal',
    url: '',
    title,
    favicon: null,
    terminalId: null,
    initialCommand,
    cwd,
    pendingCwd: pendingCwd || undefined,
    isClaude: isClaude || undefined,
    promptChain: isClaude || agentKind ? [] : undefined,
    agentKind,
    claudeAccountId,
    x: Math.round(center.x - w / 2 + cascade),
    y: Math.round(center.y - h / 2 + cascade),
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  s.addWindow(desk.id, node, replaceId);
  return replaceId ?? node.id;
}

// Standalone window for a built-in agent CLI (outside any army), starting with
// the same folder picker as the OpenCode window. Custom agents go through
// spawnCustomAgent in army.ts instead.
export function requestStandaloneAgent(kind: 'claude' | 'codex' | 'gemini' | 'opencode') {
  if (kind === 'claude') return requestClaudeTerminal();
  if (kind === 'opencode') return requestOpenCodeTerminal();
  openTerminal(kind === 'codex' ? 'Codex' : 'Gemini', kind, undefined, true, false, undefined, undefined, kind);
}

export function openNativeTerminal(worldPos?: { x: number; y: number }, replaceId?: string) {
  openTerminal('Terminal', null, worldPos, undefined, undefined, undefined, replaceId);
}

export function openTerminalAt(cwd: string) {
  return openTerminal('Terminal', null, undefined, undefined, undefined, undefined, undefined, undefined, cwd);
}

// Claude Code windows open immediately (same as any other window) but start
// out showing a directory picker in place of the terminal — see
// ClaudeDirPicker, rendered by AppWindow while node.pendingCwd is true. New
// windows auto-pin to the configured default account (if any) — still
// overridable per-window via ClaudeAccountBadge once it's running.
export function requestClaudeTerminal(worldPos?: { x: number; y: number }, replaceId?: string) {
  const defaultClaudeAccountId = useStore.getState().defaultClaudeAccountId ?? undefined;
  return openTerminal('Claude Code', 'claude', worldPos, true, true, defaultClaudeAccountId, replaceId);
}

// The command a plain Claude Code window runs: bare `claude`, or with one
// --add-dir per folder when it was started from a workspace (ClaudeWorkspace).
export function claudeLaunchCommand(node: Pick<WindowNode, 'claudeAddDirs'>): string {
  const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return ['claude', ...(node.claudeAddDirs ?? []).map((d) => `--add-dir ${quote(d)}`)].join(' ');
}

// OpenCode gets its own window the same way Claude Code does: a directory
// picker first, then `opencode` in a PTY. Tagging it with agentKind (outside
// any army) gives it OpenCode's icon, relaunch-on-restore, and the prompt
// chain queue — see agentLaunchCommand in army.ts.
export function requestOpenCodeTerminal(worldPos?: { x: number; y: number }, replaceId?: string) {
  openTerminal('OpenCode', 'opencode', worldPos, true, false, undefined, replaceId, 'opencode');
}

// Opens a real terminal window pre-seeded with a fresh, not-yet-registered
// account's isolated CLAUDE_CONFIG_DIR, so the user completes normal OAuth
// login visibly in a real PTY. It isn't added to the account pool until the
// user explicitly confirms via ClaudeAccountAddConfirm (rendered while
// node.pendingAccountSetup is true) — scraping login-success text out of the
// PTY isn't worth the fragility.
export function requestAddClaudeAccount(worldPos?: { x: number; y: number }) {
  const pendingId = uid();
  const windowId = openTerminal('Add Claude account', 'claude', worldPos, true, true, pendingId);
  if (!windowId) return;
  const desk = activeDesk(useStore.getState());
  useStore.getState().updateWindow(desk.id, windowId, { pendingAccountSetup: true });
}

export function openTextBox(worldPos?: { x: number; y: number }, replaceId?: string) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const w = 360;
  const h = 320;
  const cascade = worldPos ? 0 : (desk.windows.length % 6) * 36;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'text',
    url: '',
    title: 'Text',
    favicon: null,
    text: '',
    x: Math.round(center.x - w / 2 + cascade),
    y: Math.round(center.y - h / 2 + cascade),
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  s.addWindow(desk.id, node, replaceId);
}

// worldPos lets a paste-at-cursor caller (e.g. Ctrl/Cmd+V on the canvas)
// place the image under the pointer instead of screen-center.
export function openImage(dataUrl: string, worldPos?: { x: number; y: number }) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const w = 480;
  const h = 360;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'image',
    url: '',
    title: 'Image',
    favicon: null,
    imageDataUrl: dataUrl,
    x: Math.round(center.x - w / 2),
    y: Math.round(center.y - h / 2),
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  s.addWindow(desk.id, node);
}

// Opens (or focuses an existing) DevTools window docked to a webview window,
// as its own draggable canvas window rather than Electron's default separate
// OS window — see DevToolsView.tsx for the attach side.
export function openDevToolsWindow(source: WindowNode) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const existing = desk.windows.find(
    (win) => win.kind === 'devtools' && win.devtoolsTargetId === source.id
  );
  if (existing) {
    s.select(existing.id);
    s.bringToFront(desk.id, existing.id);
    return;
  }

  const w = 560;
  const h = source.h;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'devtools',
    url: '',
    title: `DevTools — ${source.title || source.url}`,
    favicon: null,
    devtoolsTargetId: source.id,
    x: Math.round(source.x + source.w + 16),
    y: source.y,
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  s.addWindow(desk.id, node);
}

const NATIVE_APP_TITLES: Record<NativeAppKind, string> = {
  vscode: 'VS Code'
};

// Opens a canvas window that mirrors a real, dedicated instance of a macOS
// app (see NativeAppView.tsx) — there's no window-reparenting API on macOS,
// so this is a live video feed of a window a helper process keeps off-screen,
// with clicks/keystrokes forwarded back to it.
export function openNativeApp(
  nativeApp: NativeAppKind,
  worldPos?: { x: number; y: number },
  replaceId?: string
) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const w = 1120;
  const h = 700;
  const cascade = worldPos ? 0 : (desk.windows.length % 6) * 36;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'native',
    url: '',
    title: NATIVE_APP_TITLES[nativeApp],
    favicon: null,
    nativeApp,
    x: Math.round(center.x - w / 2 + cascade),
    y: Math.round(center.y - h / 2 + cascade),
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  s.addWindow(desk.id, node, replaceId);
}

// Opens a VS Code-style window: a file tree on the left, the selected file's
// text on the right (CodeViewer.tsx). pendingCwd reuses ClaudeDirPicker (same
// "which folder" UI Claude Code/OpenCode windows use) to choose codeRootDir
// before the tree loads — kind stays 'empty' until a folder is picked so the
// window looks like any other placeholder until then, then the picker's
// caller flips it to 'code' with codeRootDir set (see openCodeViewerAt).
export function requestCodeViewer(worldPos?: { x: number; y: number }, replaceId?: string) {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return;

  const center = worldPos ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const w = 1180;
  const h = 760;
  const cascade = worldPos ? 0 : (desk.windows.length % 6) * 36;

  const node: Omit<WindowNode, 'sidebarOrder'> = {
    id: uid(),
    kind: 'terminal',
    url: '',
    title: 'Code',
    favicon: null,
    terminalId: null,
    pendingCwd: true,
    // Reuses the terminal directory-picker UI (ClaudeDirPicker) purely for
    // its folder-chooser — see AppWindow.tsx, which renders CodeDirPicker
    // instead of ClaudeDirPicker while node.kind is already 'code'. Starting
    // as kind 'code' (not 'terminal') from the first frame means a restored
    // window with pendingCwd never briefly renders as a terminal placeholder.
    x: Math.round(center.x - w / 2 + cascade),
    y: Math.round(center.y - h / 2 + cascade),
    w,
    h,
    z: Math.max(0, ...desk.windows.map((win) => win.z)) + 1,
    groupId: null
  };
  node.kind = 'code';
  s.addWindow(desk.id, node, replaceId);
  return node.id;
}

// Called once a folder is chosen for a pending 'code' window (CodeDirPicker).
export function startCodeViewerAt(deskId: string, windowId: string, rootDir: string) {
  useStore.getState().updateWindow(deskId, windowId, {
    codeRootDir: rootDir,
    codeExpandedDirs: [rootDir],
    pendingCwd: false
  });
}

// Puts `newWindowId` in the same group as `sourceWindowId`: joins its
// existing group if it has one, otherwise creates a fresh group containing
// both. Used by the code viewer's titlebar Claude/Terminal buttons so the
// new window shows up as part of the same sidebar group as the editor it was
// opened from, per Group in types.ts / assignGroup+createGroup in store.ts.
function joinSourceGroup(deskId: string, sourceWindowId: string, newWindowId: string) {
  const s = useStore.getState();
  const desk = s.desks.find((d) => d.id === deskId);
  const source = desk?.windows.find((w) => w.id === sourceWindowId);
  const groupId = source?.groupId ?? s.createGroup(deskId, source?.title || 'Code');
  if (!source?.groupId) s.assignGroup(deskId, sourceWindowId, groupId);
  s.assignGroup(deskId, newWindowId, groupId);
}

// Centre point (what openTerminal / requestCodeViewer take) for a w×h window
// placed just right of `source`, top edges aligned (plus `drop` px).
function besideWindow(source: WindowNode, w: number, h: number, drop = 0) {
  return { x: source.x + source.w + 40 + w / 2, y: source.y + drop + h / 2 };
}

// Code viewer titlebar buttons (CodeViewer.tsx): open a Claude Code or plain
// Terminal window rooted at the same folder as the editor, grouped with it
// (see joinSourceGroup) — opens beside the editor rather than replacing it,
// same "new window, same group" behavior for both entry points.
export function openClaudeFromCodeViewer(deskId: string, sourceWindowId: string, cwd: string) {
  const s = useStore.getState();
  const desk = s.desks.find((d) => d.id === deskId);
  const source = desk?.windows.find((w) => w.id === sourceWindowId);
  const worldPos = source ? besideWindow(source, 1000, 700) : undefined;
  const defaultClaudeAccountId = s.defaultClaudeAccountId ?? undefined;
  const newId = openTerminal(
    'Claude Code',
    'claude',
    worldPos,
    false,
    true,
    defaultClaudeAccountId,
    undefined,
    undefined,
    cwd
  );
  if (newId) joinSourceGroup(deskId, sourceWindowId, newId);
}

export function openTerminalFromCodeViewer(deskId: string, sourceWindowId: string, cwd: string) {
  const s = useStore.getState();
  const desk = s.desks.find((d) => d.id === deskId);
  const source = desk?.windows.find((w) => w.id === sourceWindowId);
  const worldPos = source ? besideWindow(source, 1000, 700, 48) : undefined;
  const newId = openTerminal('Terminal', null, worldPos, false, false, undefined, undefined, undefined, cwd);
  if (newId) joinSourceGroup(deskId, sourceWindowId, newId);
}

// Terminal titlebar button: a code viewer rooted at the folder the terminal
// is in right now (its live cwd, reported via OSC 7), grouped with it. The
// Claude button next to it reuses openClaudeFromCodeViewer.
export function openCodeViewerFromTerminal(deskId: string, sourceWindowId: string, dir: string) {
  const desk = useStore.getState().desks.find((d) => d.id === deskId);
  const source = desk?.windows.find((w) => w.id === sourceWindowId);
  const newId = requestCodeViewer(source ? besideWindow(source, 1180, 760) : undefined);
  if (!newId) return;
  startCodeViewerAt(deskId, newId, dir);
  joinSourceGroup(deskId, sourceWindowId, newId);
}
