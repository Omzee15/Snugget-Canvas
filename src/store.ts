import { create } from 'zustand';
import { DEFAULT_KEYBINDINGS, type KeybindingId } from './keybindings';
import type {
  AppNotification,
  ArmyLink,
  CustomAgent,
  CustomRole,
  ArmyLayout,
  ClaudeAccount,
  ClaudeWorkspace,
  Desk,
  Favorite,
  PersistedState,
  ToolMode,
  Viewport,
  WindowNode
} from './types';

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export const DEFAULT_CANVAS_BASE_COLOR = '#17181b';

export const WHEEL_SLOTS = 6;
const emptyWheel = (): (Favorite | null)[] => Array(WHEEL_SLOTS).fill(null);

export const GROUP_COLORS = [
  '#f97316',
  '#22c55e',
  '#eab308',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#ef4444',
  '#a3e635'
];

const newDesk = (name: string): Desk => ({
  id: uid(),
  name,
  windows: [],
  groups: [],
  viewport: { x: 0, y: 0, zoom: 1 }
});

interface AppState {
  desks: Desk[];
  activeDeskId: string;
  selectedWindowId: string | null;
  selectedWindowIds: string[];
  mode: ToolMode;
  spaceHeld: boolean;
  paletteOpen: boolean;
  // Set when the palette is opened to fill an existing "empty" placeholder
  // window (see AppWindow.tsx's empty-slot click handler) rather than create
  // a brand-new one — CommandPalette.tsx passes this through to every open
  // action as addWindow's replaceId, so the chosen app/site lands in that
  // exact slot instead of a fresh position.
  paletteTargetWindowId: string | null;
  hydrated: boolean;
  notifications: AppNotification[];
  unreadCount: number;
  notificationsPanelOpen: boolean;
  favorites: Favorite[];
  bookmarks: Favorite[];
  bookmarksOpen: boolean;
  wheelSlots: (Favorite | null)[];
  wheelOpen: boolean;
  wheelOrigin: { x: number; y: number } | null;
  lastClaudeDir: string;
  recentClaudeDirs: string[];
  savedClaudeDirs: string[];
  claudeWorkspaces: ClaudeWorkspace[];
  keybindings: Record<KeybindingId, string>;
  keybindingsOpen: boolean;
  canvasBaseColor: string;
  canvasGridEnabled: boolean;
  canvasBackgroundImage: string | null;
  customAgents: CustomAgent[];
  // Agent selector overlay (AgentSelector.tsx), opened with Cmd+Shift+A.
  agentSelectorOpen: boolean;
  helperOpen: boolean;
  // Short-lived message shown over the canvas (e.g. "Copied 2 windows").
  canvasHint: { text: string; at: number } | null;
  // Custom army roles and saved army layouts (see army.ts).
  customRoles: CustomRole[];
  armyLayouts: ArmyLayout[];
  // Army whose layout is being saved (SaveLayoutDialog), or null.
  layoutDialogGroupId: string | null;
  sidebarCollapsed: boolean;
  appearanceOpen: boolean;
  claudeAccounts: ClaudeAccount[];
  defaultClaudeAccountId: string | null;
  claudeAccountsOpen: boolean;
  windowGroupPickerOpen: boolean;
  windowGroupPickerWorldPos: { x: number; y: number } | null;
  // Agent army picker (AgentArmyPicker.tsx): open, and either creating a new
  // army (armyPickerGroupId null) or adding agents to an existing one.
  armyPickerOpen: boolean;
  armyPickerGroupId: string | null;
  armyPickerWorldPos: { x: number; y: number } | null;
  // Transient, never persisted: each army agent's last observed busy/idle
  // state (from Terminal.tsx's screen scan), the connection being dragged
  // out of a window's output port, and in-flight message pulses animated
  // along links (see ArmyLinks.tsx).
  agentActivity: Record<string, 'busy' | 'idle'>;
  armyLinkDraft: { deskId: string; fromId: string; x: number; y: number } | null;
  armyPulses: { id: string; from: string; to: string }[];

  hydrate: (saved: PersistedState | null) => void;
  addDesk: () => void;
  removeDesk: (id: string) => void;
  renameDesk: (id: string, name: string) => void;
  setActiveDesk: (id: string) => void;
  setViewport: (deskId: string, viewport: Viewport) => void;
  addWindow: (
    deskId: string,
    node: Omit<WindowNode, 'sidebarOrder'>,
    replaceId?: string
  ) => void;
  addWindowGroup: (
    deskId: string,
    groupId: string,
    groupName: string,
    nodes: Omit<WindowNode, 'sidebarOrder'>[],
    army?: { links: ArmyLink[] }
  ) => void;
  addWindowsToGroup: (
    deskId: string,
    groupId: string,
    nodes: Omit<WindowNode, 'sidebarOrder'>[],
    links?: ArmyLink[]
  ) => void;
  addArmyLink: (deskId: string, groupId: string, from: string, to: string) => void;
  removeArmyLink: (deskId: string, groupId: string, linkId: string) => void;
  openArmyPicker: (groupId?: string, worldPos?: { x: number; y: number }) => void;
  closeArmyPicker: () => void;
  setAgentActivity: (windowId: string, activity: 'busy' | 'idle') => void;
  setArmyLinkDraft: (draft: AppState['armyLinkDraft']) => void;
  addArmyPulse: (from: string, to: string) => void;
  updateWindow: (deskId: string, id: string, patch: Partial<WindowNode>) => void;
  removeWindow: (deskId: string, id: string) => void;
  addChainPrompt: (deskId: string, windowId: string, prompt: string) => void;
  removeChainPrompt: (deskId: string, windowId: string, index: number) => void;
  shiftChainPrompt: (deskId: string, windowId: string) => string | null;
  bringToFront: (deskId: string, id: string) => void;
  // Creates an empty plain Group (no member windows yet) and returns its id
  // synchronously — used when a window needs to join a *new* group without
  // also creating the sibling windows in one shot (unlike addWindowGroup /
  // groupSelectedWindows, which always create group + members together).
  // See openGroupedFromCodeViewer in apps.ts.
  createGroup: (deskId: string, name?: string) => string;
  renameGroup: (deskId: string, groupId: string, name: string) => void;
  removeGroup: (deskId: string, groupId: string) => void;
  assignGroup: (deskId: string, windowId: string, groupId: string | null) => void;
  groupSelectedWindows: (deskId: string, windowIds: string[]) => void;
  moveSidebarOrder: (deskId: string, windowId: string, direction: 'up' | 'down') => void;
  select: (id: string | null) => void;
  selectMany: (ids: string[]) => void;
  // Shift-click behavior: adds id to the current selection, or drops it if
  // already selected — id always becomes the "primary" selectedWindowId
  // (the one further actions like drag-start treat as the reference point)
  // except when toggling it off, where the selection's new last member (if
  // any) takes over.
  toggleSelect: (id: string) => void;
  setMode: (mode: ToolMode) => void;
  setSpaceHeld: (held: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  openPaletteForWindow: (windowId: string) => void;
  addFavorite: (f: Favorite) => void;
  removeFavorite: (url: string) => void;
  addBookmark: (f: Favorite) => void;
  removeBookmark: (url: string) => void;
  setBookmarksOpen: (open: boolean) => void;
  setWheelSlot: (index: number, fav: Favorite | null) => void;
  openWheel: (origin: { x: number; y: number }) => void;
  closeWheel: () => void;
  setLastClaudeDir: (dir: string) => void;
  addRecentClaudeDir: (dir: string) => void;
  toggleSavedClaudeDir: (dir: string) => void;
  // Inserts, or replaces the workspace with the same id.
  saveClaudeWorkspace: (ws: ClaudeWorkspace) => void;
  removeClaudeWorkspace: (id: string) => void;
  addNotification: (n: AppNotification) => void;
  markNotificationsSeen: () => void;
  setNotificationsPanelOpen: (open: boolean) => void;
  removeNotification: (id: string) => void;
  clearNotifications: () => void;
  setKeybinding: (id: KeybindingId, combo: string) => void;
  resetKeybinding: (id: KeybindingId) => void;
  resetAllKeybindings: () => void;
  setKeybindingsOpen: (open: boolean) => void;
  setCanvasBaseColor: (color: string) => void;
  setCanvasGridEnabled: (enabled: boolean) => void;
  setCanvasBackgroundImage: (dataUrl: string | null) => void;
  addCustomAgent: (agent: CustomAgent) => void;
  removeCustomAgent: (id: string) => void;
  setAgentSelectorOpen: (open: boolean) => void;
  setHelperOpen: (open: boolean) => void;
  showCanvasHint: (text: string) => void;
  addCustomRole: (role: CustomRole) => void;
  // Agents that had this role go back to Soldier.
  removeCustomRole: (id: string) => void;
  addArmyLayout: (layout: ArmyLayout) => void;
  removeArmyLayout: (id: string) => void;
  openLayoutDialog: (groupId: string) => void;
  closeLayoutDialog: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setAppearanceOpen: (open: boolean) => void;
  addClaudeAccount: (label: string, id?: string) => string;
  removeClaudeAccount: (id: string) => void;
  renameClaudeAccount: (id: string, label: string) => void;
  setDefaultClaudeAccountId: (id: string | null) => void;
  setWindowClaudeAccount: (deskId: string, windowId: string, accountId: string | null) => void;
  markAccountExhausted: (id: string, exhaustedUntil?: number) => void;
  markAccountOk: (id: string) => void;
  rotateToNextAvailableAccount: (currentAccountId: string | null) => string | null;
  // Clears 'exhausted' on accounts whose reset time has passed. Only the
  // status fields change — the account's login folder and sessions stay put.
  expireClaudeAccountCooldowns: () => void;
  setClaudeAccountsOpen: (open: boolean) => void;
  openWindowGroupPicker: (worldPos?: { x: number; y: number }) => void;
  closeWindowGroupPicker: () => void;
}

export const useStore = create<AppState>((set, get) => ({
  desks: [],
  activeDeskId: '',
  selectedWindowId: null,
  selectedWindowIds: [],
  mode: 'select',
  spaceHeld: false,
  paletteOpen: false,
  paletteTargetWindowId: null,
  hydrated: false,
  notifications: [],
  unreadCount: 0,
  notificationsPanelOpen: false,
  favorites: [],
  bookmarks: [],
  bookmarksOpen: false,
  wheelSlots: emptyWheel(),
  wheelOpen: false,
  wheelOrigin: null,
  lastClaudeDir: '',
  recentClaudeDirs: [],
  savedClaudeDirs: [],
  claudeWorkspaces: [],
  keybindings: { ...DEFAULT_KEYBINDINGS },
  keybindingsOpen: false,
  canvasBaseColor: DEFAULT_CANVAS_BASE_COLOR,
  canvasGridEnabled: true,
  canvasBackgroundImage: null,
  customAgents: [],
  agentSelectorOpen: false,
  helperOpen: false,
  canvasHint: null,
  customRoles: [],
  armyLayouts: [],
  layoutDialogGroupId: null,
  sidebarCollapsed: false,
  appearanceOpen: false,
  claudeAccounts: [],
  defaultClaudeAccountId: null,
  claudeAccountsOpen: false,
  windowGroupPickerOpen: false,
  windowGroupPickerWorldPos: null,
  armyPickerOpen: false,
  armyPickerGroupId: null,
  armyPickerWorldPos: null,
  agentActivity: {},
  armyLinkDraft: null,
  armyPulses: [],

  hydrate: (saved) =>
    set(() => {
      // Older saves may have no wheelSlots, or a different length than the
      // current WHEEL_SLOTS constant — normalize to a fixed-length array.
      const wheelSlots = emptyWheel().map((_, i) => saved?.wheelSlots?.[i] ?? null);
      const lastClaudeDir = saved?.lastClaudeDir ?? '';
      const recentClaudeDirs = saved?.recentClaudeDirs?.slice(0, 10) ?? [];
      const savedClaudeDirs = saved?.savedClaudeDirs ?? [];
      const claudeWorkspaces = saved?.claudeWorkspaces ?? [];
      // Merge over defaults so a newer app version's added shortcuts get their
      // default combo even when loading a save from before they existed.
      const keybindings = { ...DEFAULT_KEYBINDINGS, ...(saved?.keybindings ?? {}) };
      const canvasBaseColor = saved?.canvasBaseColor ?? DEFAULT_CANVAS_BASE_COLOR;
      const canvasGridEnabled = saved?.canvasGridEnabled ?? true;
      const canvasBackgroundImage = saved?.canvasBackgroundImage ?? null;
      const customAgents = saved?.customAgents ?? [];
      const customRoles = saved?.customRoles ?? [];
      const armyLayouts = saved?.armyLayouts ?? [];
      const sidebarCollapsed = saved?.sidebarCollapsed ?? false;
      const claudeAccounts = saved?.claudeAccounts ?? [];
      const defaultClaudeAccountId = saved?.defaultClaudeAccountId ?? null;
      if (saved && saved.desks.length > 0) {
        // Migrate state saved before groups / sidebarOrder existed
        const desks = saved.desks.map((d) => ({
          ...d,
          groups: d.groups ?? [],
          windows: d.windows.map((w, i) => ({
            ...w,
            kind: w.kind ?? 'web',
            groupId: w.groupId ?? null,
            // terminalId points at a shell process in the previous Electron
            // process's memory — it's always dead by the time state reloads.
            terminalId: w.kind === 'terminal' ? undefined : w.terminalId,
            // Older saves have no sidebarOrder — the array's own order is the
            // closest thing to a prior sidebar order, so seed from index.
            sidebarOrder: w.sidebarOrder ?? i
          }))
        }));
        const active = desks.some((d) => d.id === saved.activeDeskId)
          ? saved.activeDeskId
          : desks[0].id;
        return {
          desks,
          activeDeskId: active,
          favorites: saved.favorites ?? [],
          bookmarks: saved.bookmarks ?? [],
          wheelSlots,
          lastClaudeDir,
          recentClaudeDirs,
          savedClaudeDirs,
          claudeWorkspaces,
          keybindings,
          canvasBaseColor,
          canvasGridEnabled,
          sidebarCollapsed,
          canvasBackgroundImage,
          customAgents,
          customRoles,
          armyLayouts,
          claudeAccounts,
          defaultClaudeAccountId,
          hydrated: true
        };
      }
      const desk = newDesk('Desktop 1');
      return {
        desks: [desk],
        activeDeskId: desk.id,
        wheelSlots,
        lastClaudeDir,
        recentClaudeDirs,
        savedClaudeDirs,
        claudeWorkspaces,
        keybindings,
        canvasBaseColor,
        canvasGridEnabled,
        sidebarCollapsed,
        canvasBackgroundImage,
        customAgents,
        customRoles,
        armyLayouts,
        claudeAccounts,
        defaultClaudeAccountId,
        hydrated: true
      };
    }),

  addDesk: () =>
    set((s) => {
      const desk = newDesk(`Desktop ${s.desks.length + 1}`);
      return {
        desks: [...s.desks, desk],
        activeDeskId: desk.id,
        selectedWindowId: null,
        selectedWindowIds: []
      };
    }),

  removeDesk: (id) =>
    set((s) => {
      if (s.desks.length <= 1) return s;
      const desks = s.desks.filter((d) => d.id !== id);
      const activeDeskId = s.activeDeskId === id ? desks[0].id : s.activeDeskId;
      return { desks, activeDeskId, selectedWindowId: null, selectedWindowIds: [] };
    }),

  renameDesk: (id, name) =>
    set((s) => ({
      desks: s.desks.map((d) => (d.id === id ? { ...d, name } : d))
    })),

  setActiveDesk: (id) => set({ activeDeskId: id, selectedWindowId: null, selectedWindowIds: [] }),

  setViewport: (deskId, viewport) =>
    set((s) => ({
      desks: s.desks.map((d) => (d.id === deskId ? { ...d, viewport } : d))
    })),

  // replaceId lets a caller (e.g. filling in an "empty" window-group
  // placeholder from the command palette) turn an *existing* window into
  // this new node's kind/content in place, keeping that window's id and
  // slot geometry (x/y/w/h/z/groupId/sidebarOrder) rather than appending a
  // brand-new node at a freshly computed position — every open-helper in
  // apps.ts builds `node` the normal way regardless, so this is the one
  // place that needs to know about "fill in place" at all.
  addWindow: (deskId, node, replaceId) =>
    set((s) => ({
      desks: s.desks.map((d) => {
        if (d.id !== deskId) return d;
        if (replaceId) {
          const existing = d.windows.find((w) => w.id === replaceId);
          if (!existing) return d;
          return {
            ...d,
            windows: d.windows.map((w) =>
              w.id === replaceId
                ? {
                    ...node,
                    id: existing.id,
                    x: existing.x,
                    y: existing.y,
                    w: existing.w,
                    h: existing.h,
                    z: existing.z,
                    groupId: existing.groupId,
                    sidebarOrder: existing.sidebarOrder
                  }
                : w
            )
          };
        }
        const sidebarOrder = Math.max(0, ...d.windows.map((w) => w.sidebarOrder)) + 1;
        return { ...d, windows: [...d.windows, { ...node, sidebarOrder }] };
      }),
      selectedWindowId: replaceId ?? node.id,
      selectedWindowIds: [replaceId ?? node.id]
    })),

  // Creates a brand-new Group and N brand-new windows in one shot, all
  // tagged with that group — the "Window group" feature's equivalent of
  // groupSelectedWindows, but for freshly created nodes rather than an
  // existing selection (see createWindowGroup in apps.ts).
  addWindowGroup: (deskId, groupId, groupName, nodes, army) =>
    set((s) => ({
      desks: s.desks.map((d) => {
        if (d.id !== deskId) return d;
        const newGroup = {
          id: groupId,
          name: groupName,
          color: GROUP_COLORS[d.groups.length % GROUP_COLORS.length],
          ...(army ? { army } : {})
        };
        const startOrder = Math.max(0, ...d.windows.map((w) => w.sidebarOrder)) + 1;
        const withOrder = nodes.map((n, i) => ({ ...n, sidebarOrder: startOrder + i }));
        return { ...d, groups: [...d.groups, newGroup], windows: [...d.windows, ...withOrder] };
      }),
      selectedWindowId: nodes[nodes.length - 1]?.id ?? s.selectedWindowId,
      selectedWindowIds: nodes.map((n) => n.id)
    })),

  // Appends new member windows (and optionally links) to an existing group,
  // keeping the group's sidebar run contiguous by slotting the new windows
  // in right after its current last member.
  addWindowsToGroup: (deskId, groupId, nodes, links) =>
    set((s) => ({
      desks: s.desks.map((d) => {
        if (d.id !== deskId) return d;
        const sorted = [...d.windows].sort((a, b) => a.sidebarOrder - b.sidebarOrder);
        let insertAt = sorted.length;
        sorted.forEach((w, i) => {
          if (w.groupId === groupId) insertAt = i + 1;
        });
        const added = nodes.map((n) => ({ ...n, groupId, sidebarOrder: 0 }));
        const reordered = [...sorted.slice(0, insertAt), ...added, ...sorted.slice(insertAt)];
        const orderById = new Map(reordered.map((w, i) => [w.id, i]));
        return {
          ...d,
          groups: d.groups.map((g) =>
            g.id === groupId && g.army && links?.length
              ? { ...g, army: { links: [...g.army.links, ...links] } }
              : g
          ),
          windows: [...d.windows, ...added].map((w) => ({ ...w, sidebarOrder: orderById.get(w.id)! }))
        };
      }),
      selectedWindowId: nodes[nodes.length - 1]?.id ?? s.selectedWindowId,
      selectedWindowIds: nodes.map((n) => n.id)
    })),

  addArmyLink: (deskId, groupId, from, to) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? {
              ...d,
              groups: d.groups.map((g) =>
                g.id === groupId &&
                g.army &&
                from !== to &&
                !g.army.links.some((l) => l.from === from && l.to === to)
                  ? { ...g, army: { links: [...g.army.links, { id: uid(), from, to }] } }
                  : g
              )
            }
          : d
      )
    })),

  removeArmyLink: (deskId, groupId, linkId) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? {
              ...d,
              groups: d.groups.map((g) =>
                g.id === groupId && g.army
                  ? { ...g, army: { links: g.army.links.filter((l) => l.id !== linkId) } }
                  : g
              )
            }
          : d
      )
    })),

  openArmyPicker: (groupId, worldPos) =>
    set({
      armyPickerOpen: true,
      armyPickerGroupId: groupId ?? null,
      armyPickerWorldPos: worldPos ?? null
    }),
  closeArmyPicker: () =>
    set({ armyPickerOpen: false, armyPickerGroupId: null, armyPickerWorldPos: null }),

  // Written on every idle scan — skip the set() when nothing changed so it
  // doesn't re-render subscribers per PTY burst.
  setAgentActivity: (windowId, activity) =>
    set((s) =>
      s.agentActivity[windowId] === activity
        ? s
        : { agentActivity: { ...s.agentActivity, [windowId]: activity } }
    ),

  setArmyLinkDraft: (draft) => set({ armyLinkDraft: draft }),

  addArmyPulse: (from, to) => {
    const id = uid();
    set((s) => ({ armyPulses: [...s.armyPulses, { id, from, to }] }));
    setTimeout(() => set((s) => ({ armyPulses: s.armyPulses.filter((p) => p.id !== id) })), 1400);
  },

  updateWindow: (deskId, id, patch) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? { ...d, windows: d.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)) }
          : d
      )
    })),

  removeWindow: (deskId, id) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId ? { ...d, windows: d.windows.filter((w) => w.id !== id) } : d
      ),
      selectedWindowId: s.selectedWindowId === id ? null : s.selectedWindowId,
      selectedWindowIds: s.selectedWindowIds.filter((selectedId) => selectedId !== id)
    })),

  addChainPrompt: (deskId, windowId, prompt) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? {
              ...d,
              windows: d.windows.map((w) =>
                w.id === windowId ? { ...w, promptChain: [...(w.promptChain ?? []), prompt] } : w
              )
            }
          : d
      )
    })),

  removeChainPrompt: (deskId, windowId, index) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? {
              ...d,
              windows: d.windows.map((w) =>
                w.id === windowId
                  ? { ...w, promptChain: (w.promptChain ?? []).filter((_, i) => i !== index) }
                  : w
              )
            }
          : d
      )
    })),

  // Pops the front of the queue and returns it synchronously so the caller
  // (Terminal.tsx, on a task-completed event) knows exactly what to type
  // into the PTY — returns null if the chain is empty.
  shiftChainPrompt: (deskId, windowId) => {
    const desk = get().desks.find((d) => d.id === deskId);
    const win = desk?.windows.find((w) => w.id === windowId);
    const chain = win?.promptChain ?? [];
    if (chain.length === 0) return null;
    const [next, ...rest] = chain;
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? { ...d, windows: d.windows.map((w) => (w.id === windowId ? { ...w, promptChain: rest } : w)) }
          : d
      )
    }));
    return next;
  },

  bringToFront: (deskId, id) =>
    set((s) => ({
      desks: s.desks.map((d) => {
        if (d.id !== deskId) return d;
        const maxZ = Math.max(0, ...d.windows.map((w) => w.z));
        const target = d.windows.find((w) => w.id === id);
        if (!target || target.z === maxZ) return d;
        return {
          ...d,
          windows: d.windows.map((w) => (w.id === id ? { ...w, z: maxZ + 1 } : w))
        };
      })
    })),

  createGroup: (deskId, name) => {
    const groupId = uid();
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? {
              ...d,
              groups: [
                ...d.groups,
                {
                  id: groupId,
                  name: name?.trim() || `Group ${d.groups.length + 1}`,
                  color: GROUP_COLORS[d.groups.length % GROUP_COLORS.length]
                }
              ]
            }
          : d
      )
    }));
    return groupId;
  },

  renameGroup: (deskId, groupId, name) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? { ...d, groups: d.groups.map((g) => (g.id === groupId ? { ...g, name } : g)) }
          : d
      )
    })),

  removeGroup: (deskId, groupId) =>
    set((s) => ({
      desks: s.desks.map((d) =>
        d.id === deskId
          ? {
              ...d,
              groups: d.groups.filter((g) => g.id !== groupId),
              windows: d.windows.map((w) =>
                w.groupId === groupId ? { ...w, groupId: null } : w
              )
            }
          : d
      )
    })),

  // Also renormalizes sidebarOrder so the moved window's contiguous-run
  // position (see moveSidebarOrder) matches its new groupId immediately,
  // rather than only self-correcting the next time it's nudged up/down.
  assignGroup: (deskId, windowId, groupId) =>
    set((s) => ({
      desks: s.desks.map((d) => {
        if (d.id !== deskId) return d;
        const sorted = [...d.windows].sort((a, b) => a.sidebarOrder - b.sidebarOrder);
        const withoutMoved = sorted.filter((w) => w.id !== windowId);
        // Last existing member of the destination run (same groupId), or -1
        // if it's the first member / joining the ungrouped run.
        let insertAfter = -1;
        withoutMoved.forEach((w, i) => {
          if (w.groupId === groupId) insertAfter = i;
        });
        const reordered = [
          ...withoutMoved.slice(0, insertAfter + 1),
          sorted.find((w) => w.id === windowId)!,
          ...withoutMoved.slice(insertAfter + 1)
        ];
        const orderById = new Map(reordered.map((w, i) => [w.id, i]));
        return {
          ...d,
          windows: d.windows.map((w) =>
            w.id === windowId
              ? { ...w, groupId, sidebarOrder: orderById.get(w.id)! }
              : { ...w, sidebarOrder: orderById.get(w.id)! }
          )
        };
      })
    })),

  // Creates a new group from an in-canvas multi-selection (see the
  // createGroup keybinding in App.tsx) — assigns the group and also
  // collapses the selected windows' sidebarOrder into one contiguous run
  // (inserted at the earliest selected window's position) so the sidebar
  // immediately shows them together as the new group's block, matching what
  // assigning a group via the sidebar's own dropdown already implies.
  groupSelectedWindows: (deskId, windowIds) =>
    set((s) => ({
      desks: s.desks.map((d) => {
        if (d.id !== deskId || windowIds.length < 2) return d;
        const idSet = new Set(windowIds);
        const groupId = uid();
        const newGroup = {
          id: groupId,
          name: `Group ${d.groups.length + 1}`,
          color: GROUP_COLORS[d.groups.length % GROUP_COLORS.length]
        };
        const sorted = [...d.windows].sort((a, b) => a.sidebarOrder - b.sidebarOrder);
        const insertAt = sorted.findIndex((w) => idSet.has(w.id));
        const rest = sorted.filter((w) => !idSet.has(w.id));
        const selected = sorted.filter((w) => idSet.has(w.id));
        const reordered = [...rest.slice(0, insertAt), ...selected, ...rest.slice(insertAt)];
        const orderById = new Map(reordered.map((w, i) => [w.id, i]));
        return {
          ...d,
          groups: [...d.groups, newGroup],
          windows: d.windows.map((w) =>
            idSet.has(w.id)
              ? { ...w, groupId, sidebarOrder: orderById.get(w.id)! }
              : { ...w, sidebarOrder: orderById.get(w.id)! }
          )
        };
      })
    })),

  moveSidebarOrder: (deskId, windowId, direction) =>
    set((s) => ({
      desks: s.desks.map((d) => {
        if (d.id !== deskId) return d;
        const sorted = [...d.windows].sort((a, b) => a.sidebarOrder - b.sidebarOrder);
        const idx = sorted.findIndex((w) => w.id === windowId);
        const otherIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (idx === -1 || otherIdx < 0 || otherIdx >= sorted.length) return d;
        const moved = sorted[idx];
        const other = sorted[otherIdx];
        // Swapping adjacent sidebarOrder values is enough to change visual
        // position; a move that crosses into a different contiguous
        // groupId run also adopts that run's groupId (or leaves the group
        // when it crosses into the ungrouped run), so "windows in the same
        // group stay together" holds after every move, not just this one.
        const [movedOrder, otherOrder] = [moved.sidebarOrder, other.sidebarOrder];
        return {
          ...d,
          windows: d.windows.map((w) => {
            if (w.id === moved.id) {
              return { ...w, sidebarOrder: otherOrder, groupId: other.groupId };
            }
            if (w.id === other.id) {
              return { ...w, sidebarOrder: movedOrder };
            }
            return w;
          })
        };
      })
    })),

  addFavorite: (f) =>
    set((s) =>
      s.favorites.some((x) => x.url === f.url)
        ? s
        : { favorites: [...s.favorites, f] }
    ),

  removeFavorite: (url) =>
    set((s) => ({ favorites: s.favorites.filter((f) => f.url !== url) })),

  addBookmark: (f) =>
    set((s) =>
      s.bookmarks.some((x) => x.url === f.url) ? s : { bookmarks: [...s.bookmarks, f] }
    ),

  removeBookmark: (url) =>
    set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.url !== url) })),

  setBookmarksOpen: (open) => set({ bookmarksOpen: open }),

  setWheelSlot: (index, fav) =>
    set((s) => ({
      wheelSlots: s.wheelSlots.map((slot, i) => (i === index ? fav : slot))
    })),

  openWheel: (origin) => set({ wheelOpen: true, wheelOrigin: origin }),
  closeWheel: () => set({ wheelOpen: false, wheelOrigin: null }),

  setLastClaudeDir: (dir) => set({ lastClaudeDir: dir }),
  addRecentClaudeDir: (dir) =>
    set((s) => ({
      recentClaudeDirs: [dir, ...s.recentClaudeDirs.filter((d) => d !== dir)].slice(0, 10)
    })),
  toggleSavedClaudeDir: (dir) =>
    set((s) => ({
      savedClaudeDirs: s.savedClaudeDirs.includes(dir)
        ? s.savedClaudeDirs.filter((d) => d !== dir)
        : [...s.savedClaudeDirs, dir]
    })),
  saveClaudeWorkspace: (ws) =>
    set((s) => ({
      claudeWorkspaces: s.claudeWorkspaces.some((w) => w.id === ws.id)
        ? s.claudeWorkspaces.map((w) => (w.id === ws.id ? ws : w))
        : [...s.claudeWorkspaces, ws]
    })),
  removeClaudeWorkspace: (id) =>
    set((s) => ({ claudeWorkspaces: s.claudeWorkspaces.filter((w) => w.id !== id) })),

  addNotification: (n) =>
    set((s) => ({
      notifications: [n, ...s.notifications].slice(0, 100),
      // Don't bump the badge while the panel is already open and showing
      // this notification — only count ones the user hasn't had a chance to see.
      unreadCount: s.notificationsPanelOpen ? s.unreadCount : s.unreadCount + 1
    })),

  markNotificationsSeen: () => set({ unreadCount: 0 }),
  setNotificationsPanelOpen: (open) => set({ notificationsPanelOpen: open }),

  removeNotification: (id) =>
    set((s) => {
      const notifications = s.notifications.filter((n) => n.id !== id);
      // unreadCount has no per-notification "seen" flag to check against, so
      // clamp it to the list size — otherwise removing a notification that
      // was never marked seen (e.g. acted on straight from a toast, panel
      // never opened) leaves the badge overcounting forever.
      return { notifications, unreadCount: Math.min(s.unreadCount, notifications.length) };
    }),

  clearNotifications: () => set({ notifications: [], unreadCount: 0 }),

  select: (id) => set({ selectedWindowId: id, selectedWindowIds: id ? [id] : [] }),
  selectMany: (ids) =>
    set({
      selectedWindowIds: ids,
      selectedWindowId: ids.length > 0 ? ids[ids.length - 1] : null
    }),
  toggleSelect: (id) =>
    set((s) => {
      const isSelected = s.selectedWindowIds.includes(id);
      const selectedWindowIds = isSelected
        ? s.selectedWindowIds.filter((existing) => existing !== id)
        : [...s.selectedWindowIds, id];
      return {
        selectedWindowIds,
        selectedWindowId: isSelected
          ? selectedWindowIds[selectedWindowIds.length - 1] ?? null
          : id
      };
    }),
  setMode: (mode) => set({ mode }),
  setSpaceHeld: (held) => set({ spaceHeld: held }),
  // Closing the palette (via setPaletteOpen(false), Escape, etc.) always
  // clears the fill-target too — a leftover target would otherwise silently
  // redirect the *next* normal palette open (e.g. Cmd+K) into overwriting
  // whatever window was last targeted.
  setPaletteOpen: (open) => set({ paletteOpen: open, paletteTargetWindowId: open ? get().paletteTargetWindowId : null }),
  openPaletteForWindow: (windowId) => set({ paletteOpen: true, paletteTargetWindowId: windowId }),

  setKeybinding: (id, combo) =>
    set((s) => ({ keybindings: { ...s.keybindings, [id]: combo } })),
  resetKeybinding: (id) =>
    set((s) => ({ keybindings: { ...s.keybindings, [id]: DEFAULT_KEYBINDINGS[id] } })),
  resetAllKeybindings: () => set({ keybindings: { ...DEFAULT_KEYBINDINGS } }),
  setKeybindingsOpen: (open) => set({ keybindingsOpen: open }),

  setCanvasBaseColor: (color) => set({ canvasBaseColor: color }),
  setCanvasGridEnabled: (enabled) => set({ canvasGridEnabled: enabled }),
  setCanvasBackgroundImage: (dataUrl) => set({ canvasBackgroundImage: dataUrl }),
  addCustomAgent: (agent) => set((s) => ({ customAgents: [...s.customAgents, agent] })),
  removeCustomAgent: (id) => set((s) => ({ customAgents: s.customAgents.filter((a) => a.id !== id) })),
  setAgentSelectorOpen: (open) => set({ agentSelectorOpen: open }),
  setHelperOpen: (open) => set({ helperOpen: open }),
  showCanvasHint: (text) => set({ canvasHint: { text, at: Date.now() } }),
  addCustomRole: (role) => set((s) => ({ customRoles: [...s.customRoles, role] })),
  removeCustomRole: (id) =>
    set((s) => ({
      customRoles: s.customRoles.filter((r) => r.id !== id),
      customAgents: s.customAgents.map((a) => (a.role === id ? { ...a, role: 'soldier' } : a)),
      desks: s.desks.map((d) => ({
        ...d,
        windows: d.windows.map((w) => (w.armyRole === id ? { ...w, armyRole: 'soldier' } : w))
      }))
    })),
  addArmyLayout: (layout) => set((s) => ({ armyLayouts: [...s.armyLayouts, layout] })),
  removeArmyLayout: (id) => set((s) => ({ armyLayouts: s.armyLayouts.filter((l) => l.id !== id) })),
  openLayoutDialog: (groupId) => set({ layoutDialogGroupId: groupId }),
  closeLayoutDialog: () => set({ layoutDialogGroupId: null }),
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  setAppearanceOpen: (open) => set({ appearanceOpen: open }),

  addClaudeAccount: (label, id) => {
    const accountId = id ?? uid();
    set((s) => ({
      claudeAccounts: [
        ...s.claudeAccounts,
        { id: accountId, label, status: 'ok', createdAt: Date.now() }
      ],
      defaultClaudeAccountId: s.claudeAccounts.length === 0 ? accountId : s.defaultClaudeAccountId
    }));
    return accountId;
  },

  removeClaudeAccount: (id) =>
    set((s) => {
      const claudeAccounts = s.claudeAccounts.filter((a) => a.id !== id);
      const defaultClaudeAccountId =
        s.defaultClaudeAccountId === id ? claudeAccounts[0]?.id ?? null : s.defaultClaudeAccountId;
      return {
        claudeAccounts,
        defaultClaudeAccountId,
        desks: s.desks.map((d) => ({
          ...d,
          windows: d.windows.map((w) =>
            w.claudeAccountId === id ? { ...w, claudeAccountId: undefined } : w
          )
        }))
      };
    }),

  renameClaudeAccount: (id, label) =>
    set((s) => ({
      claudeAccounts: s.claudeAccounts.map((a) => (a.id === id ? { ...a, label } : a))
    })),

  setDefaultClaudeAccountId: (id) => set({ defaultClaudeAccountId: id }),

  setWindowClaudeAccount: (deskId, windowId, accountId) =>
    get().updateWindow(deskId, windowId, { claudeAccountId: accountId ?? undefined }),

  markAccountExhausted: (id, exhaustedUntil) =>
    set((s) => ({
      claudeAccounts: s.claudeAccounts.map((a) =>
        a.id === id ? { ...a, status: 'exhausted', exhaustedUntil } : a
      )
    })),

  markAccountOk: (id) =>
    set((s) => ({
      claudeAccounts: s.claudeAccounts.map((a) =>
        a.id === id ? { ...a, status: 'ok', exhaustedUntil: undefined } : a
      )
    })),

  // Cycles the pool starting just after currentAccountId, auto-promoting any
  // exhausted account whose cooldown has already passed back to 'ok' first —
  // returns the first available account other than the current one, or null
  // if nothing else can be rotated to (caller keeps the current account).
  expireClaudeAccountCooldowns: () => {
    const now = Date.now();
    set((s) => {
      if (!s.claudeAccounts.some((a) => a.status === 'exhausted' && a.exhaustedUntil !== undefined && a.exhaustedUntil <= now)) {
        return s;
      }
      return {
        claudeAccounts: s.claudeAccounts.map((a) =>
          a.status === 'exhausted' && a.exhaustedUntil !== undefined && a.exhaustedUntil <= now
            ? { ...a, status: 'ok', exhaustedUntil: undefined }
            : a
        )
      };
    });
  },

  rotateToNextAvailableAccount: (currentAccountId) => {
    get().expireClaudeAccountCooldowns();
    const pool = get().claudeAccounts;
    if (pool.length === 0) return null;
    const startIdx = Math.max(0, pool.findIndex((a) => a.id === currentAccountId));
    for (let i = 1; i <= pool.length; i++) {
      const candidate = pool[(startIdx + i) % pool.length];
      if (candidate.status !== 'exhausted' && candidate.id !== currentAccountId) return candidate.id;
    }
    return null;
  },

  setClaudeAccountsOpen: (open) => set({ claudeAccountsOpen: open }),

  openWindowGroupPicker: (worldPos) =>
    set({ windowGroupPickerOpen: true, windowGroupPickerWorldPos: worldPos ?? null }),
  closeWindowGroupPicker: () =>
    set({ windowGroupPickerOpen: false, windowGroupPickerWorldPos: null })
}));

export const activeDesk = (s: AppState): Desk =>
  s.desks.find((d) => d.id === s.activeDeskId) ?? s.desks[0];
