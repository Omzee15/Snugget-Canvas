import { useEffect, useRef } from 'react';
import { openApp, openImage } from './apps';
import { snugget } from './bridge';
import { canvasController } from './canvasController';
import { closeArmyWindow, handleArmyRequest } from './army';
import { AgentArmyPicker } from './components/AgentArmyPicker';
import { AppearanceSettings } from './components/AppearanceSettings';
import { BookmarksPanel } from './components/BookmarksPanel';
import { CanvasHint } from './components/CanvasHint';
import { CanvasView } from './components/CanvasView';
import { ClaudeAccountsSettings } from './components/ClaudeAccountsSettings';
import { CommandPalette } from './components/CommandPalette';
import { AgentSelector } from './components/AgentSelector';
import { SnuggetHelper } from './components/SnuggetHelper';
import { SaveLayoutDialog } from './components/SaveLayoutDialog';
import { Dock } from './components/Dock';
import { KeybindingsSettings } from './components/KeybindingsSettings';
import { ShortcutWheel } from './components/ShortcutWheel';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { Toolbar } from './components/Toolbar';
import { WindowGroupPicker } from './components/WindowGroupPicker';
import { comboFromEvent, hasModifier, isModifierOnly } from './keybindings';
import { activeDesk, useStore } from './store';
import { copySelectedWindows, hasWindowClip, pasteWindows } from './windowClipboard';

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

// Shift+Backspace/Delete's direct path to removing the selection — same
// army-aware close every other close affordance (titlebar ×, sidebar row ×)
// already goes through, so deleting a selected orchestrator this way also
// confirms and takes its army with it instead of just itself. Routes each
// selected window through closeArmyWindow first; a window it already
// handled (and everything that was in its army) is skipped from the
// plain removeWindow pass below so a multi-select containing both an
// orchestrator and its own soldiers doesn't double-remove or double-confirm.
const deleteSelected = () => {
  const s = useStore.getState();
  if (s.selectedWindowIds.length === 0) return;
  const desk = activeDesk(s);
  const handledIds = new Set<string>();
  for (const windowId of s.selectedWindowIds) {
    if (handledIds.has(windowId)) continue;
    const win = desk.windows.find((w) => w.id === windowId);
    if (!win) continue;
    const group = win.groupId ? desk.groups.find((g) => g.id === win.groupId) : undefined;
    if (win.armyRole === 'orchestrator' && group?.army) {
      desk.windows.filter((w) => w.groupId === group.id).forEach((w) => handledIds.add(w.id));
      closeArmyWindow(desk.id, win, group);
    } else {
      handledIds.add(windowId);
      useStore.getState().removeWindow(desk.id, windowId);
    }
  }
};

const groupSelected = () => {
  const s = useStore.getState();
  if (s.selectedWindowIds.length < 2) return;
  const desk = activeDesk(s);
  s.groupSelectedWindows(desk.id, s.selectedWindowIds);
};

export default function App() {
  const hydrated = useStore((s) => s.hydrated);
  const paletteOpen = useStore((s) => s.paletteOpen);
  const bookmarksOpen = useStore((s) => s.bookmarksOpen);
  const mode = useStore((s) => s.mode);
  const spaceHeld = useStore((s) => s.spaceHeld);
  const keybindingsOpen = useStore((s) => s.keybindingsOpen);
  const appearanceOpen = useStore((s) => s.appearanceOpen);
  const claudeAccountsOpen = useStore((s) => s.claudeAccountsOpen);
  const windowGroupPickerOpen = useStore((s) => s.windowGroupPickerOpen);
  const armyPickerOpen = useStore((s) => s.armyPickerOpen);
  const agentSelectorOpen = useStore((s) => s.agentSelectorOpen);
  const helperOpen = useStore((s) => s.helperOpen);
  const layoutDialogGroupId = useStore((s) => s.layoutDialogGroupId);

  useEffect(() => {
    snugget.loadState().then((saved) => useStore.getState().hydrate(saved));
  }, []);

  // Accounts marked "limited" go back to available once their reset time
  // passes, even if no window rotates in the meantime.
  useEffect(() => {
    const expire = () => useStore.getState().expireClaudeAccountCooldowns();
    expire();
    const timer = setInterval(expire, 60_000);
    return () => clearInterval(timer);
  }, []);

  // Debounced persistence of desks + active desk
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const unsub = useStore.subscribe((s) => {
      if (!s.hydrated) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const {
          desks,
          activeDeskId,
          favorites,
          bookmarks,
          wheelSlots,
          lastClaudeDir,
          recentClaudeDirs,
          savedClaudeDirs,
          claudeWorkspaces,
          keybindings,
          canvasBaseColor,
          canvasGridEnabled,
          canvasBackgroundImage,
          customAgents,
          customRoles,
          armyLayouts,
          sidebarCollapsed,
          claudeAccounts,
          defaultClaudeAccountId
        } = useStore.getState();
        snugget.saveState({
          desks,
          activeDeskId,
          favorites,
          bookmarks,
          wheelSlots,
          lastClaudeDir,
          recentClaudeDirs,
          savedClaudeDirs,
          claudeWorkspaces,
          keybindings,
          canvasBaseColor,
          canvasGridEnabled,
          canvasBackgroundImage,
          customAgents,
          customRoles,
          armyLayouts,
          sidebarCollapsed,
          claudeAccounts,
          defaultClaudeAccountId
        });
      }, 400);
    });
    return () => {
      unsub();
      clearTimeout(timer);
    };
  }, []);

  // IPC from main: popups from guest apps + zoom/delete/deselect hotkeys
  // pressed while a guest has focus. This path is a fixed safety net
  // (main.cjs intercepts literal Cmd+=/-/0, Shift+Backspace/Delete, and
  // Cmd+Escape before a guest page can swallow them) and doesn't follow
  // user-rebound keybindings — remapping it would require syncing custom
  // combos into the main process.
  useEffect(() => {
    snugget.onOpenUrl((url) => openApp(url));
    snugget.onHotkey(({ key, shift, meta }) => {
      if (shift && (key === 'Backspace' || key === 'Delete')) {
        deleteSelected();
        return;
      }
      if (meta && key === 'Escape') {
        useStore.getState().select(null);
        return;
      }
      if (meta && key === '\\') {
        const s = useStore.getState();
        s.setSidebarCollapsed(!s.sidebarCollapsed);
        return;
      }
      if (meta && key === 'j') {
        const s = useStore.getState();
        s.setHelperOpen(!s.helperOpen);
        return;
      }
      const c = canvasController.current;
      if (!c) return;
      if (key === '0') c.setZoomCenter(1);
      else if (key === '-') c.zoomAtCenter(1 / 1.25);
      else c.zoomAtCenter(1.25);
    });
  }, []);

  // `snugget-army` calls from agents, relayed by electron/army-bus.cjs.
  useEffect(
    () =>
      snugget.onArmyRequest(({ reqId, ...req }) => {
        let result: { ok: boolean; text: string };
        try {
          result = handleArmyRequest(req);
        } catch (err) {
          result = { ok: false, text: `Snugget error: ${String(err)}` };
        }
        snugget.armyRespond(reqId, result.ok, result.text);
      }),
    []
  );

  // Tracked purely for the W shortcut wheel, which needs to know where the
  // cursor was at the moment of the keypress (keydown events carry no
  // coordinates). A ref avoids a re-render on every mouse move.
  const lastMouse = useRef({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      lastMouse.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (s.keybindingsOpen || isModifierOnly(e)) return;
      const combo = comboFromEvent(e);
      const kb = s.keybindings;

      // Space-to-pan and Escape (close palette/wheel/bookmarks) aren't in the
      // rebindable registry — they're modal/momentary, not action triggers.
      if (e.key === 'Escape') {
        if (s.paletteOpen) s.setPaletteOpen(false);
        else if (s.agentSelectorOpen) s.setAgentSelectorOpen(false);
        else if (s.layoutDialogGroupId) s.closeLayoutDialog();
        else if (s.bookmarksOpen) s.setBookmarksOpen(false);
        else if (s.wheelOpen) s.closeWheel();
        else if (s.helperOpen) s.setHelperOpen(false);
        else if (combo === kb.deselect) s.select(null);
        return;
      }

      // Not a text-editing key, so it works even while typing in an input.
      if (combo === kb.sidebarToggle) {
        e.preventDefault();
        s.setSidebarCollapsed(!s.sidebarCollapsed);
        return;
      }

      // Like the sidebar toggle, works from inside a terminal or text box —
      // as long as it has a modifier, so a bare-key binding doesn't fire
      // while typing.
      if (combo === kb.helper && (hasModifier(combo) || !isTyping(e.target))) {
        e.preventDefault();
        s.setHelperOpen(!s.helperOpen);
        return;
      }

      // Deselect can be any combo (Cmd+Escape by default). Modifier combos
      // still work while typing in a text box; bare keys don't, so typing a
      // letter in a note doesn't clear the selection.
      if (combo === kb.deselect && (hasModifier(combo) || !isTyping(e.target))) {
        s.select(null);
        return;
      }

      // Cmd+A/Cmd+B double as native select-all/bold in text inputs — only
      // treat them as app shortcuts when focus isn't in one of those.
      if (isTyping(e.target)) return;

      if (combo === kb.agentSelector) {
        e.preventDefault();
        s.setAgentSelectorOpen(!s.agentSelectorOpen);
        return;
      }

      if (combo === kb.palette) {
        e.preventDefault();
        s.setPaletteOpen(!s.paletteOpen);
        return;
      }

      if (combo === kb.bookmarks) {
        e.preventDefault();
        s.setBookmarksOpen(!s.bookmarksOpen);
        return;
      }

      if (s.paletteOpen || s.wheelOpen || s.bookmarksOpen || s.agentSelectorOpen) return;

      const c = canvasController.current;
      if (combo === kb.shortcutWheel && !e.repeat) {
        e.preventDefault();
        s.openWheel({ ...lastMouse.current });
      } else if (combo === kb.zoomIn) {
        e.preventDefault();
        c?.zoomAtCenter(1.25);
      } else if (combo === kb.zoomOut) {
        e.preventDefault();
        c?.zoomAtCenter(1 / 1.25);
      } else if (combo === kb.zoomReset) {
        e.preventDefault();
        c?.setZoomCenter(1);
      } else if (combo === kb.zoomFit) {
        e.preventDefault();
        c?.zoomToFit();
      } else if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        s.setSpaceHeld(true);
      } else if (combo === kb.toolSelect) {
        s.setMode('select');
      } else if (combo === kb.toolHand) {
        s.setMode('hand');
      } else if (combo === kb.closeWindow) {
        e.preventDefault();
        deleteSelected();
      } else if (combo === kb.createGroup) {
        e.preventDefault();
        groupSelected();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') useStore.getState().setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Cmd+C with windows selected (and no text selected anywhere) copies the
  // windows themselves — see windowClipboard.ts. Comes through the Edit
  // menu's copy role, so it never fires while a website or terminal has focus.
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      if (isTyping(e.target) || document.getSelection()?.toString()) return;
      const text = copySelectedWindows();
      if (text === null) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', text);
    };
    window.addEventListener('copy', onCopy);
    return () => window.removeEventListener('copy', onCopy);
  }, []);

  // Paste copied windows (under the cursor when it's over the canvas, else
  // mid-screen), or an image from the clipboard as a new canvas window.
  // Skipped while focus is in a text input/textarea (e.g. the URL bar, a
  // text-box window) so normal text paste there isn't hijacked.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || useStore.getState().paletteOpen) return;
      if (hasWindowClip(e.clipboardData?.getData('text/plain') ?? '')) {
        e.preventDefault();
        const { x, y } = lastMouse.current;
        const overCanvas = document.elementFromPoint(x, y)?.closest('.canvas-area');
        pasteWindows(overCanvas ? canvasController.current?.screenToWorld(x, y) : undefined);
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageItem = Array.from(items).find((item) => item.type.startsWith('image/'));
      if (!imageItem) return;
      const file = imageItem.getAsFile();
      if (!file) return;
      e.preventDefault();
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') openImage(reader.result);
      };
      reader.readAsDataURL(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  if (!hydrated) return null;

  return (
    <div className={`app${mode === 'hand' || spaceHeld ? ' mode-hand' : ''}`}>
      <div className="app-body">
        <Sidebar />
        <div className="main">
          <CanvasView />
          <Toolbar />
          <Dock />
        </div>
      </div>
      <StatusBar />
      {paletteOpen && <CommandPalette />}
      {agentSelectorOpen && <AgentSelector />}
      {helperOpen && <SnuggetHelper />}
      {layoutDialogGroupId && <SaveLayoutDialog />}
      {bookmarksOpen && <BookmarksPanel />}
      <ShortcutWheel />
      {keybindingsOpen && <KeybindingsSettings />}
      {appearanceOpen && <AppearanceSettings />}
      {claudeAccountsOpen && <ClaudeAccountsSettings />}
      {windowGroupPickerOpen && <WindowGroupPicker />}
      {armyPickerOpen && <AgentArmyPicker />}
      <CanvasHint />
    </div>
  );
}
