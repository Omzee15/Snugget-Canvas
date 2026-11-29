// Real app/brand icons, bundled locally in public/icons/ — nothing is fetched
// at runtime. Installed macOS apps' icons were exported from the apps
// themselves; the rest were downloaded once from each service's own site.
// Paths go through BASE_URL (vite `base: './'`) so they resolve both from the
// dev server and from dist/index.html loaded over file:// in production.
import type { AgentKind, WindowNode } from './types';

export const iconSrc = (file: string) => `${import.meta.env.BASE_URL}icons/${file}`;

export const ICONS = {
  gmail: iconSrc('gmail.png'),
  googleCalendar: iconSrc('google-calendar.png'),
  googleDocs: iconSrc('google-docs.png'),
  googleMaps: iconSrc('google-maps.png'),
  notion: iconSrc('notion.png'),
  github: iconSrc('github.png'),
  youtube: iconSrc('youtube.png'),
  chatgpt: iconSrc('chatgpt.png'),
  claude: iconSrc('claude.png'),
  figma: iconSrc('figma.png'),
  spotify: iconSrc('spotify.png'),
  x: iconSrc('x.png'),
  reddit: iconSrc('reddit.png'),
  wikipedia: iconSrc('wikipedia.png'),
  chrome: iconSrc('chrome.png'),
  terminal: iconSrc('terminal.png'),
  stickies: iconSrc('stickies.png'),
  preview: iconSrc('preview.png'),
  vscode: iconSrc('vscode.png'),
  missionControl: iconSrc('mission-control.png'),
  agentArmy: iconSrc('agent-army.svg'),
  codex: iconSrc('codex.png'),
  gemini: iconSrc('gemini.png'),
  opencode: iconSrc('opencode.png'),
  snugget: iconSrc('snugget.png')
};

export const AGENT_ICON: Record<AgentKind, string> = {
  claude: ICONS.claude,
  codex: ICONS.codex,
  gemini: ICONS.gemini,
  opencode: ICONS.opencode,
  custom: ICONS.terminal
};

// Keeps the `palette-app-icon` class the old inline SVGs had, so every
// place that sizes those (palette, dock, shortcut wheel) sizes these too.
export function AppIcon({ src, size = 28, className }: { src: string; size?: number; className?: string }) {
  return (
    <img
      className={`palette-app-icon app-icon${className ? ` ${className}` : ''}`}
      src={src}
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}

// Icon for a canvas window's titlebar / sidebar row when it has no page
// favicon of its own (terminals, notes, images, …).
export function windowIconSrc(win: WindowNode): string | null {
  switch (win.kind) {
    case 'terminal':
      if (win.agentKind) return AGENT_ICON[win.agentKind];
      return win.isClaude ? ICONS.claude : ICONS.terminal;
    case 'text':
      return ICONS.stickies;
    case 'image':
      return ICONS.preview;
    case 'native':
    case 'code':
      return ICONS.vscode;
    case 'blank':
    case 'devtools':
      return ICONS.chrome;
    default:
      return null;
  }
}
