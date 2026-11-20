import { canvasController } from './canvasController';
import { activeDesk, uid, useStore } from './store';
import type { WindowNode } from './types';

// Copy/paste of whole canvas windows (Cmd+C / Cmd+V with windows selected),
// mainly to bring a window over to another desktop. The copies live here, in
// memory; the system clipboard gets a plain-text summary (each window's URL
// or title), and a paste only drops windows while that summary is still what
// the clipboard holds — once the user copies anything else, Cmd+V on the
// canvas goes back to pasting that instead.
interface Clip {
  nodes: WindowNode[];
  // Name of the plain group the copied windows all belonged to, if any —
  // pasted back as a new group of the same name.
  groupName: string | null;
  text: string;
}

let clip: Clip | null = null;

// Windows that can't stand on their own as a copy: devtools are bound to the
// window they inspect, and a pending account setup is a one-off login flow.
const copyable = (w: WindowNode) => w.kind !== 'devtools' && !w.pendingAccountSetup;

const summaryLine = (w: WindowNode) =>
  w.url || (w.kind === 'code' && w.codeRootDir) || (w.kind === 'terminal' && w.cwd) || w.title;

// Copies the selected windows on the active desktop. Returns the text to put
// on the system clipboard, or null when nothing copyable is selected.
export function copySelectedWindows(): string | null {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!desk) return null;
  const ids = s.selectedWindowIds.length ? s.selectedWindowIds : s.selectedWindowId ? [s.selectedWindowId] : [];
  const nodes = desk.windows.filter((w) => ids.includes(w.id) && copyable(w));
  if (!nodes.length) return null;

  const groupIds = new Set(nodes.map((n) => n.groupId));
  const group = groupIds.size === 1 && nodes.length > 1 ? desk.groups.find((g) => g.id === nodes[0].groupId) : undefined;
  const text = nodes.map(summaryLine).join('\n');
  clip = { nodes: structuredClone(nodes), groupName: group && !group.army ? group.name : null, text };
  s.showCanvasHint(
    `Copied ${nodes.length === 1 ? `"${nodes[0].title}"` : `${nodes.length} windows`} — press ⌘V on any desktop to paste`
  );
  return text;
}

export function hasWindowClip(clipboardText: string): boolean {
  return !!clip && clipboardText.replace(/\r\n/g, '\n') === clip.text;
}

// A fresh window with the same contents: same page, folder, note, image or
// file. Terminals get a new shell in the same folder, and Claude Code or an
// agent CLI starts again there (see ensureSession in Terminal.tsx) — the
// running session itself can't be copied. Army membership isn't carried over.
function cloneNode(w: WindowNode): Omit<WindowNode, 'sidebarOrder'> {
  const { sidebarOrder: _order, armyRole: _role, agentName: _name, ...rest } = w;
  const node: Omit<WindowNode, 'sidebarOrder'> = { ...rest, id: uid(), groupId: null };
  if (w.kind === 'terminal') {
    node.terminalId = null;
    node.terminalOutput = undefined;
    node.initialCommand = null;
    node.promptChain = w.isClaude || w.agentKind ? [] : undefined;
  }
  return node;
}

// Pastes the copied windows onto the active desktop, keeping their layout
// relative to each other, centred on `at` (world coordinates) or the middle
// of the screen. The pasted windows end up selected.
export function pasteWindows(at?: { x: number; y: number }): boolean {
  const s = useStore.getState();
  const desk = activeDesk(s);
  if (!clip || !desk) return false;

  const minX = Math.min(...clip.nodes.map((n) => n.x));
  const minY = Math.min(...clip.nodes.map((n) => n.y));
  const maxX = Math.max(...clip.nodes.map((n) => n.x + n.w));
  const maxY = Math.max(...clip.nodes.map((n) => n.y + n.h));
  const center = at ?? canvasController.current?.screenCenterToWorld() ?? { x: 0, y: 0 };
  const dx = Math.round(center.x - (minX + maxX) / 2);
  const dy = Math.round(center.y - (minY + maxY) / 2);
  const topZ = Math.max(0, ...desk.windows.map((w) => w.z));

  const nodes = [...clip.nodes]
    .sort((a, b) => a.z - b.z)
    .map((w, i) => ({ ...cloneNode(w), x: w.x + dx, y: w.y + dy, z: topZ + 1 + i }));

  if (clip.groupName) {
    const groupId = uid();
    s.addWindowGroup(
      desk.id,
      groupId,
      clip.groupName,
      nodes.map((n) => ({ ...n, groupId }))
    );
  } else {
    for (const n of nodes) s.addWindow(desk.id, n);
    s.selectMany(nodes.map((n) => n.id));
  }
  s.showCanvasHint(`Pasted ${nodes.length === 1 ? `"${nodes[0].title}"` : `${nodes.length} windows`}`);
  return true;
}
