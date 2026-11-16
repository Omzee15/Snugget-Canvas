export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

// 'native' windows mirror a real macOS app (see NativeAppView.tsx +
// electron/native/mirror-helper): there's no public window-reparenting API
// on macOS, so instead a helper process launches a dedicated window of the
// app, moves it off (virtual) screen, streams its contents as JPEG frames,
// and turns pointer/keyboard input back into synthetic events posted at it.
// z is a monotonically increasing stamp; windows render in stable array order
// with CSS z-index, because reordering <webview> elements in the DOM destroys
// and reloads the running guest app.
export type NativeAppKind = 'vscode';

// A registered Claude account, isolated via its own CLAUDE_CONFIG_DIR (see
// electron/main.cjs createTerminalSession) — the real directory path is
// derived from `id` on the main-process side only, the renderer never needs
// to know it.
export interface ClaudeAccount {
  id: string;
  label: string;
  status: 'ok' | 'exhausted';
  // epoch ms; set on rate-limit detection, best-effort parsed from the CLI's
  // own message or a flat fallback cooldown — see Terminal.tsx.
  exhaustedUntil?: number;
  createdAt: number;
}

export interface WindowNode {
  id: string;
  kind: 'web' | 'blank' | 'terminal' | 'text' | 'image' | 'native' | 'devtools' | 'empty' | 'code';
  url: string;
  title: string;
  // Set once a user manually renames this window (see Sidebar.tsx) — while
  // true, a webview's own page-title-updated events no longer overwrite it.
  titleOverridden?: boolean;
  favicon: string | null;
  terminalId?: string | null;
  terminalOutput?: string;
  // Command to auto-run once when this terminal's PTY is first created (e.g.
  // "claude"). Cleared right after being sent so it never re-fires.
  initialCommand?: string | null;
  // Last known working directory (reported by the shell via OSC 7), used to
  // start a respawned or restored session back where the user left off
  // instead of always resetting to home.
  cwd?: string;
  // When true, this terminal window shows a directory-picker in place of the
  // terminal itself — the PTY isn't started until a directory is chosen.
  pendingCwd?: boolean;
  // True for a terminal opened via "Claude Code" specifically (independent
  // of title, which the user can rename) — gates the prompt-chain "+"
  // button/queue UI to terminals actually running Claude Code.
  isClaude?: boolean;
  // Queued follow-up prompts for this terminal's Claude Code session, in
  // order — the front of the queue is auto-typed and submitted the next
  // time Claude Code reports (via prompt_task_completed) that it's done.
  promptChain?: string[];
  // Which registered Claude account (see ClaudeAccount) this window's PTY
  // should run under — unset means plain inherited env (today's behavior,
  // shared with the system-wide `claude` CLI). Changing this while a
  // session is live tears it down and respawns under the new account (see
  // Terminal.tsx's account-switch subscription).
  claudeAccountId?: string;
  // Extra folders a Claude Code window was started with from a workspace
  // (passed as --add-dir) — kept so a restore or account switch relaunches
  // `claude` with the same folders.
  claudeAddDirs?: string[];
  // True only while this window is the live OAuth-login flow for a
  // not-yet-confirmed new account (see requestAddClaudeAccount in apps.ts) —
  // gates ClaudeAccountAddConfirm's banner instead of the normal account badge.
  pendingAccountSetup?: boolean;
  text?: string;
  imageDataUrl?: string;
  // Which app a 'native' window mirrors.
  nativeApp?: NativeAppKind;
  // For a 'devtools' window: the inspected window's id, used to look up its
  // live <webview> and re-attach on mount (e.g. after a reload/restore).
  devtoolsTargetId?: string;
  // For a 'code' window (CodeViewer.tsx, a VS Code-style file tree + editor):
  // the folder it's rooted at, the currently open file's absolute path, that
  // file's last-saved content (used to detect unsaved changes across a
  // remount/restore), and which tree folders are expanded — kept here so a
  // restored session reopens looking the same as when the app quit.
  codeRootDir?: string;
  codeOpenPath?: string | null;
  codeSavedContent?: string;
  codeExpandedDirs?: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  groupId: string | null;
  // Agent-army membership (see src/army.ts) — only set on terminal windows
  // created inside an army group. agentKind picks the CLI launched in the PTY
  // (and how its idle/busy state is read), armyRole is the user-picked role
  // shown in the titlebar and handed to the agent in its briefing, and
  // agentName is the handle other agents address it by (`snugget-army send
  // <agentName> …`). agentCommand is the launch command for a 'custom' agent.
  agentKind?: AgentKind;
  armyRole?: ArmyRole;
  agentName?: string;
  agentCommand?: string;
  // Position in the left sidebar list — independent of z (canvas stacking)
  // and creation order, so the user can reorder the sidebar without
  // affecting anything on the canvas. Windows sort by this within a desk;
  // a contiguous run of the same groupId renders as that group's block.
  sidebarOrder: number;
}

export type AgentKind = 'claude' | 'codex' | 'gemini' | 'opencode' | 'custom';

// Built-in roles, plus any custom role's id (see CustomRole below).
export type ArmyRole = 'orchestrator' | 'soldier' | 'planner' | 'reviewer' | 'tester' | (string & {});

// A role the user created (e.g. "Editor"), with the briefing its agents get.
export interface CustomRole {
  id: string;
  label: string;
  guidance: string;
}

// A saved army layout: its members (names, roles, providers, folders and
// positions relative to the army's top-left corner) and the links between
// them, by member index.
export interface ArmyLayoutMember {
  handle: string;
  role: ArmyRole;
  kind: AgentKind;
  command?: string;
  cwd?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ArmyLayout {
  id: string;
  name: string;
  members: ArmyLayoutMember[];
  links: { from: number; to: number }[];
}

// A directed connection drawn between two windows of the same army: `from`
// may prompt `to` (`snugget-army send`), and `to` may answer back
// (`snugget-army reply`). Window ids, not agent names, so renames are free.
export interface ArmyLink {
  id: string;
  from: string;
  to: string;
}

export interface Group {
  id: string;
  name: string;
  color: string;
  // Present when this group is an agent army rather than a plain window group.
  army?: { links: ArmyLink[] };
}

export interface Desk {
  id: string;
  name: string;
  windows: WindowNode[];
  groups: Group[];
  viewport: Viewport;
}

export type NotificationKind = 'approval' | 'success' | 'question' | 'limit' | 'stopped' | 'info';

export interface AppNotification {
  id: string;
  deskId: string;
  windowId: string;
  appTitle: string;
  favicon: string | null;
  // The task this is about (Claude Code's own topic title when known);
  // what kind of alert it is comes from `kind`.
  title: string;
  body: string;
  time: number;
  // 'approval' and 'limit' notifications get quick-action buttons
  // (Enter/Esc/y/n) that send a raw keystroke to the originating terminal's PTY.
  kind?: NotificationKind;
  terminalId?: string | null;
}

// Non-website window kinds that can be favourited (see BUILTIN_ITEMS in
// CommandPalette.tsx) alongside real URLs.
export type BuiltinAppKind =
  | 'blank'
  | 'terminal'
  | 'claude'
  | 'text'
  | 'vscode'
  | 'windowGroup'
  | 'agentArmy'
  | 'opencode'
  | 'codeViewer';

export interface Favorite {
  name: string;
  url: string;
  // Present when this favorite is a built-in window kind rather than a
  // website — used to reopen the right kind of window instead of trying to
  // load `url` as a page.
  builtin?: BuiltinAppKind;
}

export interface MemoryInfo {
  totalKB: number;
  freeKB: number;
  appBytes: number;
}

// Code viewer (CodeViewer.tsx) filesystem shapes — see fs:read-dir/read-file/
// write-file in electron/main.cjs.
export interface CodeEntry {
  name: string;
  path: string;
  isDir: boolean;
}

export interface CodeDirListing {
  path: string;
  entries: CodeEntry[];
  error?: string;
}

export interface CodeFileResult {
  path: string;
  content?: string;
  error?: string;
}

export interface CodeWriteResult {
  ok: boolean;
  error?: string;
}

// A named set of folders, from anywhere on disk, that one Claude Code session
// works across: started in dirs[0] as `claude --add-dir <each dir>` (see
// claudeLaunchCommand in apps.ts).
export interface ClaudeWorkspace {
  id: string;
  name: string;
  dirs: string[];
}

export interface PersistedState {
  desks: Desk[];
  activeDeskId: string;
  favorites?: Favorite[];
  // Saved websites via the titlebar's bookmark (save) button or Shift+B
  // picker — distinct from favorites (which also cover built-in app kinds
  // and feed the shortcut wheel).
  bookmarks?: Favorite[];
  // Fixed-length (WHEEL_SLOTS) array of the apps assigned to the shortcut
  // wheel (press W); a null entry is a blank slot shown with a + icon.
  wheelSlots?: (Favorite | null)[];
  // Directory last used to start a Claude Code terminal, prefilled next time
  // the "which directory?" prompt opens.
  lastClaudeDir?: string;
  // Up to the last 10 distinct directories Claude Code was started in, most
  // recent first — shown as quick picks in the same prompt.
  recentClaudeDirs?: string[];
  // Folders the user starred in that prompt, shown under "Saved" beside the
  // recents, plus named multi-folder workspaces (see ClaudeWorkspace).
  savedClaudeDirs?: string[];
  claudeWorkspaces?: ClaudeWorkspace[];
  // Registered Claude accounts (see ClaudeAccount) and which one new Claude
  // Code windows auto-pin to — empty/null means today's plain behavior
  // (inherited env, no CLAUDE_CONFIG_DIR override).
  claudeAccounts?: ClaudeAccount[];
  defaultClaudeAccountId?: string | null;
  // User-customized shortcut combos, keyed by KeybindingId; missing entries
  // fall back to DEFAULT_KEYBINDINGS (see keybindings.ts).
  keybindings?: Record<string, string>;
  // Canvas appearance (see AppearanceSettings.tsx) — the base color the grid
  // renders on top of, and whether the grid is shown at all.
  canvasBaseColor?: string;
  canvasGridEnabled?: boolean;
  // Left sidebar folded down to its narrow icon column.
  sidebarCollapsed?: boolean;
  // Custom canvas background, as a data URL (see AppearanceSettings.tsx).
  canvasBackgroundImage?: string | null;
  // Saved agent templates (see AgentSelector.tsx).
  customAgents?: CustomAgent[];
  customRoles?: CustomRole[];
  armyLayouts?: ArmyLayout[];
}

// A saved agent template: which AI provider to run, the folder it works in,
// and its army role. Opening one from the agent selector spawns it as an army
// member, so it gets the same ports and links as any other army agent.
export interface CustomAgent {
  id: string;
  name: string;
  kind: AgentKind;
  // Launch command, used only when kind is 'custom'.
  command?: string;
  cwd: string;
  role: ArmyRole;
}

export type ToolMode = 'select' | 'hand';

// Wire types for the native-app mirror (see electron/native-mirror.cjs and
// electron/native/mirror-helper/MirrorHelper.swift for the other end) — a
// read-only preview, so this is frames + status only, no input.
export interface NativeFramePayload {
  windowId: string;
  jpeg: Uint8Array;
}

export interface NativeMessagePayload {
  windowId: string;
  type: string;
  message?: string;
  frame?: { x: number; y: number; w: number; h: number };
  scale?: number;
}

// A raw Chrome DevTools Protocol notification, forwarded from a target
// WebContents' contents.debugger — see DevToolsView.tsx / cdp.ts.
export interface DebuggerEventPayload {
  nodeId: string;
  method: string;
  params: any;
}

// One headless Claude call for the Snugget helper (src/helper.ts).
export interface HelperRequest {
  systemPrompt: string;
  prompt: string;
  schema: object;
  accountId?: string;
}

export type HelperResponse = { ok: true; data: unknown; home: string } | { ok: false; error: string };

declare global {
  interface Window {
    snugget: {
      loadState: () => Promise<PersistedState | null>;
      saveState: (state: PersistedState) => void;
      onOpenUrl: (cb: (url: string) => void) => void;
      onHotkey: (cb: (payload: { key: string; shift?: boolean; meta?: boolean }) => void) => void;
      getMemory: () => Promise<MemoryInfo | null>;
      askHelper: (request: HelperRequest) => Promise<HelperResponse>;
      openExternal: (url: string) => void;
      chooseFolder: (startDir?: string) => Promise<string | null>;
      chooseImage: () => Promise<string | null>;
      readCodeDir: (dirPath: string) => Promise<CodeDirListing>;
      readCodeFile: (filePath: string) => Promise<CodeFileResult>;
      writeCodeFile: (filePath: string, content: string) => Promise<CodeWriteResult>;
        createTerminal: (
          cols?: number,
          rows?: number,
          cwd?: string,
          accountId?: string
        ) => Promise<{ id: string; output: string }>;
        sendTerminalInput: (id: string, input: string) => void;
        resizeTerminal: (id: string, cols: number, rows: number) => void;
        destroyTerminal: (id: string) => Promise<void>;
        onTerminalData: (cb: (payload: { id: string; chunk: string }) => void) => () => void;
        onTerminalExit: (cb: (payload: { id: string; exitCode: number }) => void) => () => void;
      googleSignIn: () => Promise<{ connected: boolean; error?: string }>;
      googleStatus: () => Promise<{ connected: boolean }>;
      googleSignOut: () => Promise<{ connected: boolean }>;
      openNativeApp: (windowId: string, app: NativeAppKind) => Promise<void>;
      closeNativeApp: (windowId: string) => Promise<void>;
      onNativeFrame: (cb: (payload: NativeFramePayload) => void) => () => void;
      onNativeMessage: (cb: (payload: NativeMessagePayload) => void) => () => void;
      debuggerAttach: (nodeId: string, targetId: number) => Promise<boolean>;
      debuggerSendCommand: (nodeId: string, method: string, params?: unknown) => Promise<any>;
      debuggerDetach: (nodeId: string) => Promise<void>;
      onDebuggerEvent: (cb: (payload: DebuggerEventPayload) => void) => () => void;
      onArmyRequest: (
        cb: (payload: {
          reqId: number;
          op: string;
          agent: string;
          to?: string;
          text?: string;
          system?: string;
          scriptPath?: string;
        }) => void
      ) => () => void;
      armyRespond: (reqId: number, ok: boolean, text: string) => void;
      webviewPreload: string;
    };
  }
}
