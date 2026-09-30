// Icons for the built-in PRESETS list (see apps.ts) — the services' real
// icons, bundled locally in public/icons/ (see appIcons.tsx). Keyed by the
// preset's exact URL so a favourite created from a preset picks up the same
// icon.
import type { ReactNode } from 'react';
import { AppIcon, ICONS } from './appIcons';

export const PRESET_ICONS: Record<string, ReactNode> = {
  'https://mail.google.com': <AppIcon src={ICONS.gmail} />,
  'https://calendar.google.com': <AppIcon src={ICONS.googleCalendar} />,
  'https://docs.google.com': <AppIcon src={ICONS.googleDocs} />,
  'https://www.notion.so': <AppIcon src={ICONS.notion} />,
  'https://github.com': <AppIcon src={ICONS.github} />,
  'https://www.youtube.com': <AppIcon src={ICONS.youtube} />,
  'https://chatgpt.com': <AppIcon src={ICONS.chatgpt} />,
  'https://claude.ai': <AppIcon src={ICONS.claude} />,
  'https://www.figma.com': <AppIcon src={ICONS.figma} />,
  'https://open.spotify.com': <AppIcon src={ICONS.spotify} />,
  'https://x.com': <AppIcon src={ICONS.x} />,
  'https://www.reddit.com': <AppIcon src={ICONS.reddit} />,
  'https://www.wikipedia.org': <AppIcon src={ICONS.wikipedia} />,
  'https://maps.google.com': <AppIcon src={ICONS.googleMaps} />
};
