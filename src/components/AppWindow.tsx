import { memo, useEffect, useRef, useState } from 'react';
import {
  CHROME_UA,
  normalizeUrl,
  openClaudeFromCodeViewer,
  openCodeViewerFromTerminal,
  openDevToolsWindow,
  openInNativeBrowser,
  openTerminalFromCodeViewer,
  startCodeViewerAt,
  titleForUrl
} from '../apps';
import { closeArmyWindow } from '../army';
import { snugget } from '../bridge';
import { canvasController } from '../canvasController';
import { dragListen } from '../drag';
import { formatCombo } from '../keybindings';
import { activeDesk, uid, useStore } from '../store';
import { ICONS, windowIconSrc } from '../appIcons';
import { ArmyPorts, ArmyTitleControls } from './ArmyControls';
import { BlankBookmarks } from './BlankBookmarks';
import { ClaudeAccountAddConfirm } from './ClaudeAccountAddConfirm';
import { ClaudeAccountBadge } from './ClaudeAccountBadge';
import { ClaudeDirPicker } from './ClaudeDirPicker';
import { CodeViewer } from './CodeViewer';
import { DevToolsView } from './DevToolsView';
import { NativeAppView } from './NativeAppView';
import { PromptChain } from './PromptChain';
import { Terminal } from './Terminal';
import { WindowSizeMenu } from './WindowSizeMenu';
import type { WindowNode } from '../types';

const MIN_W = 280;
const MIN_H = 180;

// Titlebar space is tight — show just the current folder (and its parent for
// context) rather than the full absolute path.
function shortCwd(cwd: string | undefined): string | null {
  if (!cwd) return null;
  const parts = cwd.split('/').filter(Boolean);
  if (parts.length === 0) return '/';
  return parts.length === 1 ? parts[0] : `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

// Injected into the guest's main world on dom-ready: replaces the Notification
// API so guest apps' notifications surface in the canvas bell instead of
// (silently) going nowhere. __snuggetNotify is exposed by the webview preload.
const NOTIFICATION_SHIM = `(() => {
  if (window.__snuggetNotifPatched) return;
  window.__snuggetNotifPatched = true;
  class SnuggetNotification {
    constructor(title, options) {
      options = options || {};
      this.title = title;
      this.body = options.body || '';
      try {
        if (window.__snuggetNotify) window.__snuggetNotify(title, options.body || '');
      } catch (e) {}
    }
    static requestPermission(cb) {
      if (cb) cb('granted');
      return Promise.resolve('granted');
    }
    close() {}
    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() { return false; }
  }
  SnuggetNotification.permission = 'granted';
  try { window.Notification = SnuggetNotification; } catch (e) {}
})()`;

type Dir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const DIRS: Dir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

interface Props {
  deskId: string;
  node: WindowNode;
  groupColor: string | null;
  // True when this window belongs to an agent-army group (src/army.ts).
  inArmy?: boolean;
}

export const AppWindow = memo(function AppWindow({ deskId, node, groupColor, inArmy }: Props) {
  const isBlank = node.kind === 'blank';
  const isTerminal = node.kind === 'terminal';
  const isText = node.kind === 'text';
  const isImage = node.kind === 'image';
  const isNative = node.kind === 'native';
  const isDevtools = node.kind === 'devtools';
  const isEmpty = node.kind === 'empty';
  const isCode = node.kind === 'code';
  const isWebview = !isTerminal && !isText && !isImage && !isNative && !isDevtools && !isEmpty && !isCode;
  const isArmyAgent = !!inArmy && isTerminal && !!node.agentKind;
  const selected = useStore(
    (s) =>
      s.activeDeskId === deskId &&
      (s.selectedWindowId === node.id || s.selectedWindowIds.includes(node.id))
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const wvRef = useRef<HTMLElement | null>(null);
  // Stable src: node.url keeps updating as the guest navigates (for
  // persistence), but rewriting the src attribute would reload the app.
  const [loadedUrl, setLoadedUrl] = useState(() => node.url || 'about:blank');
  const [draftUrl, setDraftUrl] = useState(() => node.url);
  const [copied, setCopied] = useState(false);
  const nodeRef = useRef(node);
  nodeRef.current = node;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // Deselecting a window (clicking the canvas background, another window,
  // etc.) doesn't retarget OS/DOM keyboard focus on its own — without this,
  // whatever was focused inside (a text box, the terminal's hidden textarea,
  // a webview's guest input) keeps eating keystrokes even though the window
  // no longer looks selected.
  useEffect(() => {
    if (selected) return;
    const root = rootRef.current;
    if (root?.contains(document.activeElement)) {
      (document.activeElement as HTMLElement | null)?.blur();
    }
  }, [selected]);

  useEffect(() => {
    if (!isBlank) return;
    setDraftUrl(node.url);
  }, [isBlank, node.url]);

  useEffect(() => {
    const wv = wvRef.current as any;
    if (!wv) return;

    const s = () => useStore.getState();
    const onTitle = (e: any) => {
      if (isBlank && !nodeRef.current.url) return;
      if (nodeRef.current.titleOverridden) return;
      s().updateWindow(deskId, node.id, { title: e.title });
    };
    const onFavicon = (e: any) =>
      s().updateWindow(deskId, node.id, { favicon: e.favicons?.[0] ?? null });
    const onNavigate = (e: any) => {
      if (e.url && /^https?:/.test(e.url)) s().updateWindow(deskId, node.id, { url: e.url });
    };
    const onFocus = () => {
      s().setActiveDesk(deskId);
      s().select(node.id);
      s().bringToFront(deskId, node.id);
    };
    const onIpc = (e: any) => {
      if (e.channel === 'app-notification') {
        const p = e.args[0] ?? {};
        const win = nodeRef.current;
        s().addNotification({
          id: uid(),
          deskId,
          windowId: node.id,
          appTitle: win.title || win.url,
          favicon: win.favicon,
          title: p.title ?? '',
          body: p.body ?? '',
          time: Date.now()
        });
        return;
      }
      if (e.channel === 'canvas-pan') {
        // Only pan on behalf of an unselected window — a selected one should
        // keep scrolling its own content like a normal browser tab.
        if (selectedRef.current) return;
        const p = e.args[0];
        canvasController.current?.panBy(p.deltaX, p.deltaY);
        return;
      }
      if (e.channel !== 'canvas-wheel') return;
      const m = e.args[0];
      const rect = wv.getBoundingClientRect();
      const zoom = activeDesk(s()).viewport.zoom;
      canvasController.current?.zoomAtScreenPoint(
        rect.left + m.x * zoom,
        rect.top + m.y * zoom,
        Math.exp(-m.deltaY * 0.008)
      );
    };
    const onDomReady = () => {
      try {
        wv.executeJavaScript(NOTIFICATION_SHIM).catch(() => {});
      } catch {
        /* webview being torn down */
      }
    };

    wv.addEventListener('page-title-updated', onTitle);
    wv.addEventListener('page-favicon-updated', onFavicon);
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);
    wv.addEventListener('focus', onFocus);
    wv.addEventListener('ipc-message', onIpc);
    wv.addEventListener('dom-ready', onDomReady);
    return () => {
      wv.removeEventListener('dom-ready', onDomReady);
      wv.removeEventListener('page-title-updated', onTitle);
      wv.removeEventListener('page-favicon-updated', onFavicon);
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onNavigate);
      wv.removeEventListener('focus', onFocus);
      wv.removeEventListener('ipc-message', onIpc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deskId, isBlank, node.id]);

  const commitBlankUrl = (raw = draftUrl.trim()) => {
    if (!raw) return;
    const nextUrl = normalizeUrl(raw);
    setLoadedUrl(nextUrl);
    useStore.getState().updateWindow(deskId, node.id, {
      url: nextUrl,
      title: titleForUrl(nextUrl),
      favicon: null
    });
  };

  const browserUrl = draftUrl.trim() || node.url.trim();

  const openExternal = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!browserUrl) return;
    openInNativeBrowser(normalizeUrl(browserUrl));
  };

  const copyUrl = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!node.url) return;
    navigator.clipboard.writeText(node.url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  const isFav = useStore((s) => !!node.url && s.favorites.some((f) => f.url === node.url));
  const toggleFav = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!node.url) return;
    const s = useStore.getState();
    if (isFav) s.removeFavorite(node.url);
    else s.addFavorite({ name: node.title || titleForUrl(node.url), url: node.url });
  };

  const isBookmarked = useStore((s) => !!node.url && s.bookmarks.some((b) => b.url === node.url));
  const bookmarksCombo = useStore((s) => s.keybindings.bookmarks);
  const toggleBookmark = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!node.url) return;
    const s = useStore.getState();
    if (isBookmarked) s.removeBookmark(node.url);
    else s.addBookmark({ name: node.title || titleForUrl(node.url), url: node.url });
  };

  const selectSelf = (shiftKey?: boolean) => {
    const s = useStore.getState();
    if (shiftKey) s.toggleSelect(node.id);
    else s.select(node.id);
    s.bringToFront(deskId, node.id);
  };

  const currentZoom = () => activeDesk(useStore.getState()).viewport.zoom;

  // Drag/resize mutate the DOM directly and commit to the store once on
  // release — a store write per pointermove re-renders the tree and stutters.
  const onTitleBarPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const s = useStore.getState();
    if (s.mode === 'hand' || s.spaceHeld) return; // let the canvas pan
    e.stopPropagation();

    // Shift-click is a discrete add/remove-from-selection action, not a drag
    // gesture — toggle and stop, same as clicking an unselected window's
    // guard overlay with shift held.
    if (e.shiftKey) {
      s.toggleSelect(node.id);
      s.bringToFront(deskId, node.id);
      return;
    }

    // Dragging an already-selected window in a multi-selection should move
    // the whole group — only collapse to single-select if this window isn't
    // part of the current selection.
    const inMultiSelect = s.selectedWindowIds.includes(node.id) && s.selectedWindowIds.length > 1;

    // Option+drag duplicates the window — like Finder's copy-on-drag, the
    // original stays exactly where it is (so a live terminal session, say,
    // keeps running completely undisturbed — its React component/DOM node
    // never unmounts) and the new copy is what follows the cursor. A cloned
    // terminal starts its own fresh PTY rather than inheriting the live one.
    let dragId = node.id;
    if (e.altKey) {
      const src = nodeRef.current;
      const cloneId = uid();
      // Give the clone a genuinely higher z, not src's (tied) one — a tie
      // only renders on top by coincidence of DOM/array order, and
      // bringToFront's "already at max, skip" check treats a tied z as
      // already-on-top, so the original would stop responding to selection
      // until some other window broke the tie first.
      const maxZ = Math.max(0, ...activeDesk(s).windows.map((w) => w.z));
      s.addWindow(deskId, {
        ...src,
        id: cloneId,
        z: maxZ + 1,
        terminalId: src.kind === 'terminal' ? null : src.terminalId,
        // A cloned army agent needs its own handle — unset falls back to an
        // id-derived one (see handleOf in army.ts) until the user renames it.
        agentName: undefined
      });
      if (!inMultiSelect) dragId = cloneId;
    }

    if (!inMultiSelect) {
      s.select(dragId);
      s.bringToFront(deskId, dragId);
    } else {
      s.bringToFront(deskId, node.id);
    }

    const groupIds = inMultiSelect ? s.selectedWindowIds : [dragId];
    const groupStart = new Map<string, { x: number; y: number }>();
    const world = rootRef.current?.closest('.world');
    {
      const desk = activeDesk(useStore.getState());
      for (const id of groupIds) {
        const win = desk.windows.find((w) => w.id === id);
        if (win) groupStart.set(id, { x: win.x, y: win.y });
      }
    }

    // Resolved lazily (not all up front) — a just-cloned window's DOM node
    // doesn't exist yet at this exact instant (React hasn't committed the
    // new window), but will by the time the first real pointermove fires.
    const groupEls = new Map<string, HTMLElement>();
    const resolveEl = (id: string): HTMLElement | null => {
      const cached = groupEls.get(id);
      if (cached) return cached;
      const el =
        id === node.id ? rootRef.current : (world?.querySelector(`[data-window-id="${id}"]`) as HTMLElement | null);
      if (el) groupEls.set(id, el);
      return el;
    };

    const start = { mx: e.clientX, my: e.clientY };
    const finalPos = new Map(groupStart);
    dragListen(
      (ev) => {
        const zoom = currentZoom();
        const dx = (ev.clientX - start.mx) / zoom;
        const dy = (ev.clientY - start.my) / zoom;
        for (const [id, from] of groupStart) {
          const next = { x: from.x + dx, y: from.y + dy };
          finalPos.set(id, next);
          const el = resolveEl(id);
          if (el) {
            el.style.left = `${next.x}px`;
            el.style.top = `${next.y}px`;
          }
        }
      },
      () => {
        const st = useStore.getState();
        for (const [id, pos] of finalPos) st.updateWindow(deskId, id, pos);
      }
    );
  };

  const onResizePointerDown = (dir: Dir) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const s = useStore.getState();
    if (s.mode === 'hand' || s.spaceHeld) return;
    e.stopPropagation();
    selectSelf();
    const start = { mx: e.clientX, my: e.clientY, ...nodeRef.current };
    let cur = { x: start.x, y: start.y, w: start.w, h: start.h };
    dragListen(
      (ev) => {
        const zoom = currentZoom();
        const dx = (ev.clientX - start.mx) / zoom;
        const dy = (ev.clientY - start.my) / zoom;
        let { x, y, w, h } = start;
        if (dir.includes('e')) w = Math.max(MIN_W, start.w + dx);
        if (dir.includes('s')) h = Math.max(MIN_H, start.h + dy);
        if (dir.includes('w')) {
          w = Math.max(MIN_W, start.w - dx);
          x = start.x + start.w - w;
        }
        if (dir.includes('n')) {
          h = Math.max(MIN_H, start.h - dy);
          y = start.y + start.h - h;
        }
        cur = { x, y, w, h };
        const el = rootRef.current;
        if (el) {
          el.style.left = `${x}px`;
          el.style.top = `${y}px`;
          el.style.width = `${w}px`;
          el.style.height = `${h}px`;
        }
      },
      () => useStore.getState().updateWindow(deskId, node.id, cur)
    );
  };

  const nav = (action: 'back' | 'forward' | 'reload') => (e: React.MouseEvent) => {
    e.stopPropagation();
    const wv = wvRef.current as any;
    if (!wv) return;
    try {
      if (action === 'back') wv.goBack();
      else if (action === 'forward') wv.goForward();
      else wv.reload();
    } catch {
      /* webview not ready yet */
    }
  };

  const openDevTools = (e: React.MouseEvent) => {
    e.stopPropagation();
    openDevToolsWindow(node);
  };

  const close = (e: React.MouseEvent) => {
    e.stopPropagation();
    const s = useStore.getState();
    const desk = s.desks.find((d) => d.id === deskId);

    // Closing an army's orchestrator takes the whole army with it (asks
    // first) — see closeArmyWindow in army.ts.
    const group = node.groupId ? desk?.groups.find((g) => g.id === node.groupId) : undefined;
    if (closeArmyWindow(deskId, node, group)) return;

    // A devtools window has no page of its own once its target is gone.
    desk?.windows
      .filter((win) => win.kind === 'devtools' && win.devtoolsTargetId === node.id)
      .forEach((win) => s.removeWindow(deskId, win.id));
    s.removeWindow(deskId, node.id);
  };

  return (
    <div
      ref={rootRef}
      data-window-id={node.id}
      className={`app-window${selected ? ' selected' : ''}${isArmyAgent ? ' army-agent' : ''}`}
      style={{
        left: node.x,
        top: node.y,
        width: node.w,
        height: node.h,
        zIndex: node.z,
        borderColor: groupColor ?? undefined
      }}
      onPointerDown={(e) => {
        if (e.button === 0) selectSelf(e.shiftKey);
      }}
    >
      <div
        className="titlebar"
        onPointerDown={onTitleBarPointerDown}
        onDoubleClick={() => canvasController.current?.focusWindow(node.id)}
      >
        <div className="titlebar-main">
          {node.favicon || windowIconSrc(node) ? (
            <img className="favicon" src={node.favicon || windowIconSrc(node)!} alt="" draggable={false} />
          ) : (
            <span className="favicon-dot" />
          )}
          <span className="title">{node.title || node.url || (isEmpty ? 'Empty slot' : '')}</span>
          {isTerminal && node.cwd && (
            <span className="title-cwd">{shortCwd(node.cwd)}</span>
          )}
          {isArmyAgent && <ArmyTitleControls deskId={deskId} node={node} />}
          {isTerminal && node.isClaude && !node.pendingCwd && (
            <ClaudeAccountBadge deskId={deskId} node={node} />
          )}
          {isWebview && node.url && (
            <button
              className={`title-fav${isFav ? ' faved' : ''}`}
              title={isFav ? 'Remove from favourites' : 'Add to favourites'}
              onClick={toggleFav}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {isFav ? '★' : '☆'}
            </button>
          )}
          {isWebview && node.url && (
            <button
              className={`title-bookmark${isBookmarked ? ' bookmarked' : ''}`}
              title={
                isBookmarked
                  ? 'Remove bookmark'
                  : `Add bookmark (${formatCombo(bookmarksCombo)} to view all)`
              }
              onClick={toggleBookmark}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <svg
                viewBox="0 0 24 24"
                fill={isBookmarked ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 3.5h12a1 1 0 0 1 1 1V21l-7-4-7 4V4.5a1 1 0 0 1 1-1Z" />
              </svg>
            </button>
          )}
          {isWebview && node.url && (
            <button
              className={`title-copy${copied ? ' copied' : ''}`}
              title={copied ? 'Copied!' : 'Copy URL'}
              onClick={copyUrl}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {copied ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="12" height="12" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              )}
            </button>
          )}
          <div className="titlebar-actions">
            {isWebview && !isBlank && (
              <button title="Open in browser" onClick={openExternal} onPointerDown={(e) => e.stopPropagation()}>
                ↗
              </button>
            )}
            {isWebview && !isBlank && (
              <div className="nav-pair">
                <button title="Back" onClick={nav('back')} onPointerDown={(e) => e.stopPropagation()}>
                  ‹
                </button>
                <button
                  title="Forward"
                  onClick={nav('forward')}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  ›
                </button>
              </div>
            )}
            {isWebview && (
              <button
                title="Reload"
                onClick={nav('reload')}
                onPointerDown={(e) => e.stopPropagation()}
              >
                ⟳
              </button>
            )}
            {isWebview && (
              <button
                className="title-devtools"
                title="Open Developer Tools"
                onClick={openDevTools}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {'</>'}
              </button>
            )}
            {isTerminal && !isArmyAgent && node.cwd && !node.pendingCwd && !node.pendingAccountSetup && (
              <>
                {/* Claude Code (or another agent CLI) already runs here, so
                    offer a plain shell in its folder instead of another Claude. */}
                {node.isClaude || node.agentKind ? (
                  <button
                    className="title-code-terminal"
                    title={`Open Terminal in ${shortCwd(node.cwd)} (same group)`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openTerminalFromCodeViewer(deskId, node.id, node.cwd!);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <img src={ICONS.terminal} alt="" draggable={false} />
                  </button>
                ) : (
                  <button
                    className="title-code-claude"
                    title={`Open Claude Code in ${shortCwd(node.cwd)} (same group)`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openClaudeFromCodeViewer(deskId, node.id, node.cwd!);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <img src={ICONS.claude} alt="" draggable={false} />
                  </button>
                )}
                <button
                  className="title-code-viewer"
                  title={`Open code viewer in ${shortCwd(node.cwd)} (same group)`}
                  onClick={(e) => {
                    e.stopPropagation();
                    openCodeViewerFromTerminal(deskId, node.id, node.cwd!);
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <img src={ICONS.vscode} alt="" draggable={false} />
                </button>
              </>
            )}
            {isCode && node.codeRootDir && !node.pendingCwd && (
              <>
                <button
                  className="title-code-claude"
                  title="Open Claude Code here (same group)"
                  onClick={(e) => {
                    e.stopPropagation();
                    openClaudeFromCodeViewer(deskId, node.id, node.codeRootDir!);
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <img src={ICONS.claude} alt="" draggable={false} />
                </button>
                <button
                  className="title-code-terminal"
                  title="Open Terminal here (same group)"
                  onClick={(e) => {
                    e.stopPropagation();
                    openTerminalFromCodeViewer(deskId, node.id, node.codeRootDir!);
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <img src={ICONS.terminal} alt="" draggable={false} />
                </button>
              </>
            )}
            {!isEmpty && <WindowSizeMenu deskId={deskId} node={node} rootRef={rootRef} />}
            <button
              className="close"
              title="Close window"
              onClick={close}
              onPointerDown={(e) => e.stopPropagation()}
            >
              ×
            </button>
          </div>
        </div>
        {isWebview && (
          <div className="titlebar-url">
            {isBlank ? (
              <div className="blank-url-shell">
                <input
                  className="blank-url-input"
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitBlankUrl();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  placeholder="Enter a website URL"
                  spellCheck={false}
                />
                <button
                  className="blank-url-go"
                  title="Load URL"
                  onClick={(e) => {
                    e.stopPropagation();
                    commitBlankUrl();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  Go
                </button>
              </div>
            ) : (
              node.url && <span className="url-display">{node.url}</span>
            )}
          </div>
        )}
      </div>
      <div className="window-content">
        {/* Unselected windows shouldn't forward clicks/scroll into their own
           content (terminal/webview) — but pointer-events:none on the content
           lets the click fall through to whatever's painted behind it (e.g. a
           lower window or the canvas) instead of just selecting this one. An
           opaque-to-pointer overlay catches the click here first. */}
        {!selected && (
          <div className="window-guard" onPointerDown={(e) => selectSelf(e.shiftKey)} />
        )}
        {isTerminal ? (
          <div className="terminal-shell">
            {node.pendingCwd ? (
              <ClaudeDirPicker deskId={deskId} node={node} />
            ) : (
              <Terminal deskId={deskId} node={node} />
            )}
          </div>
        ) : isText ? (
          <textarea
            className="text-box"
            value={node.text ?? ''}
            placeholder="Type a note…"
            spellCheck={false}
            onChange={(e) => useStore.getState().updateWindow(deskId, node.id, { text: e.target.value })}
            onPointerDown={(e) => e.stopPropagation()}
          />
        ) : isImage ? (
          <div className="image-box">
            {node.imageDataUrl && <img src={node.imageDataUrl} alt="" draggable={false} />}
          </div>
        ) : isNative ? (
          <NativeAppView node={node} />
        ) : isDevtools ? (
          <DevToolsView deskId={deskId} node={node} />
        ) : isCode ? (
          <div className="code-shell">
            {node.pendingCwd ? (
              <ClaudeDirPicker
                deskId={deskId}
                node={node}
                heading="Open a folder…"
                confirmLabel="Open"
                onChoose={(path) => startCodeViewerAt(deskId, node.id, path)}
              />
            ) : (
              <CodeViewer deskId={deskId} node={node} />
            )}
          </div>
        ) : isEmpty ? (
          <button
            className="empty-slot"
            onClick={() => useStore.getState().openPaletteForWindow(node.id)}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="empty-slot-plus">+</span>
            <span className="empty-slot-label">Choose what to open</span>
          </button>
        ) : (
          <webview
            ref={wvRef as any}
            src={loadedUrl}
            partition="persist:apps"
            allowpopups={'true' as unknown as boolean}
            useragent={CHROME_UA}
            preload={snugget.webviewPreload || undefined}
          />
        )}
        {isBlank && !node.url && (
          <BlankBookmarks
            query={draftUrl}
            onOpen={(url) => {
              setDraftUrl(url);
              commitBlankUrl(url);
            }}
          />
        )}
      </div>
      {DIRS.map((dir) => (
        <div key={dir} className={`rs rs-${dir}`} onPointerDown={onResizePointerDown(dir)} />
      ))}
      {isTerminal && (node.isClaude || node.agentKind) && !node.pendingCwd && (
        <PromptChain deskId={deskId} node={node} />
      )}
      {isArmyAgent && <ArmyPorts deskId={deskId} node={node} color={groupColor} />}
      {isTerminal && node.pendingAccountSetup && (
        <ClaudeAccountAddConfirm deskId={deskId} node={node} />
      )}
    </div>
  );
});
