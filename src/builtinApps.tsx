import type { ReactNode } from 'react';
import { AppIcon, ICONS } from './appIcons';
import {
  openBlankPage,
  openNativeTerminal,
  openTextBox,
  requestClaudeTerminal,
  requestCodeViewer,
  requestOpenCodeTerminal
} from './apps';
import { useStore } from './store';
import type { BuiltinAppKind } from './types';

// Real app icons (bundled in public/icons/, see appIcons.tsx): a browser
// window uses Chrome's (windows are Chromium webviews), a text box Stickies',
// a window group Mission Control's. Agent army has no real-world app, so its
// icon is an app-style one drawn for Snugget.
export const NEW_WINDOW_ICON = <AppIcon src={ICONS.chrome} />;
export const TERMINAL_ICON = <AppIcon src={ICONS.terminal} />;
export const TEXT_ICON = <AppIcon src={ICONS.stickies} />;
export const CLAUDE_ICON = <AppIcon src={ICONS.claude} />;
export const OPENCODE_ICON = <AppIcon src={ICONS.opencode} />;
// No longer offered as a tile in the Apps grid (see BUILTIN_ITEMS below), but
// kept mapped in BUILTIN_ICON so a favorite/shortcut-wheel slot saved before
// removal still renders instead of a blank/broken icon.
export const VSCODE_ICON = <AppIcon src={ICONS.vscode} />;
export const WINDOW_GROUP_ICON = <AppIcon src={ICONS.missionControl} />;
export const AGENT_ARMY_ICON = <AppIcon src={ICONS.agentArmy} />;

// Non-website window kinds (terminal, text, blank, Claude, a mirrored native
// app) shown as regular tiles alongside websites in the Apps grid and the
// shortcut wheel's picker. `kind` doubles as the favorite's `builtin` tag and
// gives each tile a stable pseudo-URL to key/dedupe on.
// replaceId (when given) lets a tile fill an existing "empty" window-group
// placeholder in place (see openPaletteForWindow in store.ts) instead of
// creating a brand-new window — every action here already accepts it and
// forwards to addWindow, except "Window group" itself, which always creates
// a fresh set of placeholders and ignores it.
export const BUILTIN_ITEMS: {
  name: string;
  icon: ReactNode;
  action: (worldPos?: { x: number; y: number }, replaceId?: string) => void;
  kind: BuiltinAppKind;
}[] = [
  { name: 'New window', icon: NEW_WINDOW_ICON, action: openBlankPage, kind: 'blank' },
  { name: 'Terminal', icon: TERMINAL_ICON, action: openNativeTerminal, kind: 'terminal' },
  { name: 'Claude Code', icon: CLAUDE_ICON, action: requestClaudeTerminal, kind: 'claude' },
  { name: 'OpenCode', icon: OPENCODE_ICON, action: requestOpenCodeTerminal, kind: 'opencode' },
  { name: 'Code Viewer', icon: VSCODE_ICON, action: requestCodeViewer, kind: 'codeViewer' },
  { name: 'Text box', icon: TEXT_ICON, action: openTextBox, kind: 'text' },
  {
    name: 'Window group',
    icon: WINDOW_GROUP_ICON,
    action: (worldPos) => useStore.getState().openWindowGroupPicker(worldPos),
    kind: 'windowGroup'
  },
  {
    name: 'Agent army',
    icon: AGENT_ARMY_ICON,
    action: (worldPos) => useStore.getState().openArmyPicker(undefined, worldPos),
    kind: 'agentArmy'
  }
];

export const BUILTIN_ICON: Record<BuiltinAppKind, ReactNode> = {
  blank: NEW_WINDOW_ICON,
  terminal: TERMINAL_ICON,
  claude: CLAUDE_ICON,
  text: TEXT_ICON,
  vscode: VSCODE_ICON,
  windowGroup: WINDOW_GROUP_ICON,
  agentArmy: AGENT_ARMY_ICON,
  opencode: OPENCODE_ICON,
  codeViewer: VSCODE_ICON
};

export const builtinUrl = (kind: BuiltinAppKind) => `app:${kind}`;

export const openBuiltin = (
  kind: BuiltinAppKind,
  worldPos?: { x: number; y: number },
  replaceId?: string
) => BUILTIN_ITEMS.find((b) => b.kind === kind)?.action(worldPos, replaceId);
