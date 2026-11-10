import { useEffect, useRef, useState } from 'react';
import { normalizeUrl, openApp } from '../apps';
import { canvasController } from '../canvasController';
import { dragListen } from '../drag';
import { activeDesk, useStore } from '../store';
import type { Viewport } from '../types';
import { AppWindow } from './AppWindow';
import { ArmyLinks } from './ArmyLinks';

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;

// What a drag-and-drop onto the canvas has to look like to become a browser
// window — deliberately stricter than normalizeUrl (which treats anything
// without a '.' as a Google search): dragging a link should always open
// that link, but dragging an arbitrary text selection shouldn't silently
// turn into a search window. A real URL (any scheme) or a bare domain-looking
// string both qualify; anything else is ignored.
function urlFromDrop(dt: DataTransfer): string | null {
  // Browsers (and most apps with "drag this link out") put the actual link
  // in text/uri-list, one URI per line, '#'-prefixed lines are comments.
  const uriList = dt.getData('text/uri-list');
  const fromList = uriList
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'));
  if (fromList) return fromList;

  const text = dt.getData('text/plain').trim();
  if (!text) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
  // A bare domain/host, optionally with a path — e.g. "github.com" or
  // "example.com/some/path" dragged as plain text rather than a real link.
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text) && !text.includes(' ')) return `https://${text}`;
  return null;
}
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

interface LayerRefs {
  world: HTMLDivElement | null;
  gridMinor: HTMLDivElement | null;
  gridMajor: HTMLDivElement | null;
}

// Blueprint-style two-tier grid: fine minor lines every cell, a bolder major
// line every 5 cells. These are two separate elements (not one multi-layer
// background) specifically so they can fade out independently — zoomed out
// far enough, the minor lines would be sub-pixel noise, but the major lines
// should stay visible as long as possible instead of the grid vanishing
// entirely. Both are imperatively updated on every pan/zoom frame (see
// `apply` below) without React re-rendering per frame.
const GRID_CELL = 24;
const GRID_MAJOR_EVERY = 5;

const minorGridStyle = (vp: Viewport) => {
  const size = GRID_CELL * vp.zoom;
  const hidden = vp.zoom < 0.2;
  return {
    backgroundSize: `${size}px ${size}px, ${size}px ${size}px`,
    backgroundPosition: `${vp.x}px ${vp.y}px, ${vp.x}px ${vp.y}px`,
    opacity: hidden ? 0 : 1,
    // opacity:0 alone still paints a densely tiled gradient every frame at
    // low zoom (visible as flicker/jank under load) — visibility actually
    // skips paint while staying cheap to flip back, unlike display:none
    // which would trigger layout. Only ever forced to 'hidden' here, never
    // to 'visible': CSS visibility is inherited, but a child can locally
    // override an ancestor's 'hidden' back to 'visible' — forcing 'visible'
    // here would do exactly that for every desk's own grid regardless of
    // whether its .desk-layer ancestor is the active (visible) one, which
    // is how every desk's grid lines used to show through at once. Leaving
    // it unset here instead lets it inherit .desk-layer's own visibility.
    visibility: hidden ? ('hidden' as const) : undefined
  };
};

// Below this, major-grid tiles are a few px or less — individual lines are
// no longer perceptible, but the browser was still repainting a densely
// tiled gradient across the full viewport every frame (visible as flicker
// under load, and pure wasted GPU work either way), so it fades out here
// instead of only at MIN_ZOOM/6 (unreachable — MIN_ZOOM itself is 0.05).
const MAJOR_GRID_FADE_ZOOM = 0.1;

const majorGridStyle = (vp: Viewport) => {
  const size = GRID_CELL * vp.zoom * GRID_MAJOR_EVERY;
  const hidden = vp.zoom < MAJOR_GRID_FADE_ZOOM;
  return {
    backgroundSize: `${size}px ${size}px, ${size}px ${size}px`,
    backgroundPosition: `${vp.x}px ${vp.y}px, ${vp.x}px ${vp.y}px`,
    opacity: hidden ? 0 : 1,
    // See minorGridStyle's comment — only ever forces 'hidden', never
    // 'visible', so an inactive desk's own grid still inherits its
    // .desk-layer ancestor's visibility:hidden instead of overriding it.
    visibility: hidden ? ('hidden' as const) : undefined
  };
};

export function CanvasView() {
  const areaRef = useRef<HTMLDivElement>(null);
  const desks = useStore((s) => s.desks);
  const activeDeskId = useStore((s) => s.activeDeskId);
  const canvasBaseColor = useStore((s) => s.canvasBaseColor);
  const canvasGridEnabled = useStore((s) => s.canvasGridEnabled);
  const canvasBackgroundImage = useStore((s) => s.canvasBackgroundImage);
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  // True while something link-shaped is being dragged over the canvas —
  // purely a visual highlight (see .canvas-area.drop-target in styles.css),
  // doesn't gate the actual drop logic.
  const [dropHighlight, setDropHighlight] = useState(false);

  // Fast path: gestures mutate the DOM directly at rAF cadence and only
  // commit to the store on a trailing debounce — React re-rendering every
  // wheel tick is what makes panning feel choppy.
  const layerRefs = useRef<Record<string, LayerRefs>>({});
  const vpRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const rafId = useRef(0);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Keep the live viewport in sync when the active desk changes / hydrates.
  // Also clears the PREVIOUSLY active desk's grid elements of the inline
  // visibility:'visible' the per-frame apply() loop (below) leaves on them
  // while a desk is active — apply() only ever touches the active desk's
  // own refs, so switching away would otherwise leave that inline style in
  // place and the now-inactive desk's grid would keep rendering on top of
  // the new active one, through its own .desk-layer's visibility:hidden,
  // the same way the initial-render bug this fixes used to.
  const prevActiveDeskId = useRef(activeDeskId);
  useEffect(() => {
    const prevRefs = layerRefs.current[prevActiveDeskId.current];
    if (prevRefs && prevActiveDeskId.current !== activeDeskId) {
      if (prevRefs.gridMinor) prevRefs.gridMinor.style.removeProperty('visibility');
      if (prevRefs.gridMajor) prevRefs.gridMajor.style.removeProperty('visibility');
    }
    prevActiveDeskId.current = activeDeskId;

    const desk = useStore.getState().desks.find((d) => d.id === activeDeskId);
    if (desk) vpRef.current = { ...desk.viewport };
  }, [activeDeskId]);

  useEffect(() => {
    const areaRect = () => areaRef.current!.getBoundingClientRect();

    const apply = () => {
      const s = useStore.getState();
      const refs = layerRefs.current[s.activeDeskId];
      const vp = vpRef.current;
      if (refs?.world) {
        refs.world.style.transform = `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`;
      }
      // This path only ever touches the ACTIVE desk's own refs (looked up
      // by s.activeDeskId above), so forcing 'visible' here is safe — unlike
      // minorGridStyle/majorGridStyle's own 'visibility' field (used for
      // every desk's initial JSX render, active or not), which deliberately
      // leaves the not-hidden case unset so an inactive desk's grid inherits
      // its .desk-layer ancestor's visibility:hidden instead of overriding it.
      if (refs?.gridMinor) {
        const g = minorGridStyle(vp);
        refs.gridMinor.style.backgroundSize = g.backgroundSize;
        refs.gridMinor.style.backgroundPosition = g.backgroundPosition;
        refs.gridMinor.style.opacity = String(g.opacity);
        refs.gridMinor.style.visibility = g.visibility ?? 'visible';
      }
      if (refs?.gridMajor) {
        const g = majorGridStyle(vp);
        refs.gridMajor.style.backgroundSize = g.backgroundSize;
        refs.gridMajor.style.backgroundPosition = g.backgroundPosition;
        refs.gridMajor.style.opacity = String(g.opacity);
        refs.gridMajor.style.visibility = g.visibility ?? 'visible';
      }
    };

    const requestApply = () => {
      if (rafId.current) return;
      rafId.current = requestAnimationFrame(() => {
        rafId.current = 0;
        apply();
      });
    };

    const commit = () => {
      clearTimeout(commitTimer.current);
      const s = useStore.getState();
      s.setViewport(s.activeDeskId, { ...vpRef.current });
    };

    const commitSoon = () => {
      clearTimeout(commitTimer.current);
      commitTimer.current = setTimeout(commit, 150);
    };

    const setVp = (x: number, y: number, zoom: number) => {
      vpRef.current = { x, y, zoom };
      requestApply();
      commitSoon();
    };

    const zoomAtScreenPoint = (sx: number, sy: number, factor: number) => {
      if (!areaRef.current) return;
      const vp = vpRef.current;
      const rect = areaRect();
      const px = sx - rect.left;
      const py = sy - rect.top;
      const nz = clampZoom(vp.zoom * factor);
      const ratio = nz / vp.zoom;
      setVp(px - (px - vp.x) * ratio, py - (py - vp.y) * ratio, nz);
    };

    const zoomAtCenter = (factor: number) => {
      const rect = areaRect();
      zoomAtScreenPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
    };

    const setZoomCenter = (zoom: number) => {
      zoomAtCenter(clampZoom(zoom) / vpRef.current.zoom);
    };

    const zoomToFit = () => {
      const s = useStore.getState();
      const desk = activeDesk(s);
      const rect = areaRect();
      if (desk.windows.length === 0) {
        setVp(0, 0, 1);
        return;
      }
      const minX = Math.min(...desk.windows.map((w) => w.x));
      const minY = Math.min(...desk.windows.map((w) => w.y));
      const maxX = Math.max(...desk.windows.map((w) => w.x + w.w));
      const maxY = Math.max(...desk.windows.map((w) => w.y + w.h));
      const bw = maxX - minX;
      const bh = maxY - minY;
      const zoom = clampZoom(Math.min((rect.width - 160) / bw, (rect.height - 160) / bh, 1.5));
      setVp(
        rect.width / 2 - (minX + bw / 2) * zoom,
        rect.height / 2 - (minY + bh / 2) * zoom,
        zoom
      );
      commit();
    };

    const focusWindow = (windowId: string) => {
      const s = useStore.getState();
      const desk = activeDesk(s);
      const win = desk.windows.find((w) => w.id === windowId);
      if (!win) return;
      const rect = areaRect();
      const zoom = clampZoom(
        Math.min(1, (rect.width - 120) / win.w, (rect.height - 120) / win.h)
      );
      setVp(
        rect.width / 2 - (win.x + win.w / 2) * zoom,
        rect.height / 2 - (win.y + win.h / 2) * zoom,
        zoom
      );
      // Immediate commit: sidebar navigation can call this right after a desk
      // switch, and the desk-change effect re-syncs vpRef from the store.
      commit();
      s.select(windowId);
      s.bringToFront(desk.id, windowId);
    };

    // Fit the window to the screen width-wise: 10% margin on the left, the
    // window spanning 80% of the canvas width, vertically centered.
    const jumpToWindow = (windowId: string) => {
      const s = useStore.getState();
      const desk = activeDesk(s);
      const win = desk.windows.find((w) => w.id === windowId);
      if (!win) return;
      const rect = areaRect();
      const zoom = clampZoom((rect.width * 0.8) / win.w);
      setVp(
        rect.width * 0.1 - win.x * zoom,
        rect.height / 2 - (win.y + win.h / 2) * zoom,
        zoom
      );
      commit();
      s.select(windowId);
      s.bringToFront(desk.id, windowId);
    };

    const screenCenterToWorld = () => {
      const vp = vpRef.current;
      const rect = areaRect();
      return {
        x: (rect.width / 2 - vp.x) / vp.zoom,
        y: (rect.height / 2 - vp.y) / vp.zoom
      };
    };

    const panBy = (dx: number, dy: number) => {
      const vp = vpRef.current;
      setVp(vp.x - dx, vp.y - dy, vp.zoom);
    };

    const screenToWorld = (sx: number, sy: number) => {
      const rect = areaRect();
      const vp = vpRef.current;
      return {
        x: (sx - rect.left - vp.x) / vp.zoom,
        y: (sy - rect.top - vp.y) / vp.zoom
      };
    };

    canvasController.current = {
      zoomAtScreenPoint,
      zoomAtCenter,
      setZoomCenter,
      zoomToFit,
      focusWindow,
      jumpToWindow,
      screenCenterToWorld,
      screenToWorld,
      panBy,
      getZoom: () => vpRef.current.zoom
    };

    const area = areaRef.current;
    if (!area) return;

    const screenRectToWorldRect = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const topLeft = screenToWorld(Math.min(a.x, b.x), Math.min(a.y, b.y));
      const bottomRight = screenToWorld(Math.max(a.x, b.x), Math.max(a.y, b.y));
      return {
        left: topLeft.x,
        top: topLeft.y,
        right: bottomRight.x,
        bottom: bottomRight.y
      };
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) {
        const target = e.target as HTMLElement;
        const windowEl = target.closest('.app-window') as HTMLElement | null;
        const id = windowEl?.dataset.windowId;
        const s = useStore.getState();
        const isSelected = !!id && (s.selectedWindowId === id || s.selectedWindowIds.includes(id));
        // A selected window's own content (terminal scrollback, text box, …)
        // should fully own its scroll, including at its top/bottom edge —
        // e.g. xterm.js lets a wheel event bubble once there's nothing left
        // to scroll. Bail out here instead of treating that as a canvas pan.
        if (isSelected && target.closest('.window-content')) return;
      }
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) {
        zoomAtScreenPoint(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.008));
      } else {
        const vp = vpRef.current;
        setVp(vp.x - e.deltaX, vp.y - e.deltaY, vp.zoom);
      }
    };
    area.addEventListener('wheel', onWheel, { passive: false });

    // Dragging a link in from anywhere (a browser tab, Finder, Slack, …)
    // and dropping it on the canvas opens it as a new browser window right
    // there. dragover must preventDefault() or the browser refuses the drop
    // entirely. dragenter/dragleave fire on every child element the drag
    // passes over as it bubbles, not just once at .canvas-area's own
    // boundary — a depth counter (rather than toggling on every event) is
    // what keeps the highlight on continuously while hovering over a child
    // window instead of flickering off and back on.
    let dragDepth = 0;
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'link';
    };
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragDepth++;
      setDropHighlight(true);
    };
    const onDragLeave = (e: DragEvent) => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDropHighlight(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepth = 0;
      setDropHighlight(false);
      const url = e.dataTransfer && urlFromDrop(e.dataTransfer);
      if (!url) return;
      openApp(normalizeUrl(url), screenToWorld(e.clientX, e.clientY));
    };
    area.addEventListener('dragover', onDragOver);
    area.addEventListener('dragenter', onDragEnter);
    area.addEventListener('dragleave', onDragLeave);
    area.addEventListener('drop', onDrop);

    const onPointerDown = (e: PointerEvent) => {
      const s = useStore.getState();
      const target = e.target as HTMLElement;
      const isBg = target.dataset?.canvasBg !== undefined;
      const panMode = e.button === 1 || s.mode === 'hand' || s.spaceHeld || e.shiftKey;

      if (!panMode && !(e.button === 0 && isBg)) return;
      if (e.button === 0 && isBg && !panMode) {
        e.preventDefault();
        const rect = areaRect();
        const startClient = { x: e.clientX, y: e.clientY };
        let curClient = startClient;
        const start = { x: startClient.x - rect.left, y: startClient.y - rect.top };
        let cur = start;
        setMarquee({ x: start.x, y: start.y, w: 0, h: 0 });
        document.body.classList.add('box-selecting');
        dragListen(
          (ev) => {
            curClient = { x: ev.clientX, y: ev.clientY };
            cur = { x: curClient.x - rect.left, y: curClient.y - rect.top };
            setMarquee({
              x: Math.min(start.x, cur.x),
              y: Math.min(start.y, cur.y),
              w: Math.abs(cur.x - start.x),
              h: Math.abs(cur.y - start.y)
            });
          },
          () => {
            document.body.classList.remove('box-selecting');
            setMarquee(null);
            const dx = Math.abs(cur.x - start.x);
            const dy = Math.abs(cur.y - start.y);
            if (dx < 4 && dy < 4) {
              s.select(null);
              return;
            }

            const desk = activeDesk(useStore.getState());
            const box = screenRectToWorldRect(startClient, curClient);
            const matches = desk.windows
              .filter(
                (win) =>
                  win.x < box.right &&
                  win.x + win.w > box.left &&
                  win.y < box.bottom &&
                  win.y + win.h > box.top
              )
              .sort((a, b) => a.z - b.z)
              .map((win) => win.id);

            if (matches.length === 0) s.select(null);
            else s.selectMany(matches);
          }
        );
        return;
      }

      e.preventDefault();
      document.body.classList.add('panning');
      let last = { x: e.clientX, y: e.clientY };
      dragListen(
        (ev) => {
          const vp = vpRef.current;
          vpRef.current = {
            x: vp.x + ev.clientX - last.x,
            y: vp.y + ev.clientY - last.y,
            zoom: vp.zoom
          };
          last = { x: ev.clientX, y: ev.clientY };
          requestApply();
        },
        () => {
          document.body.classList.remove('panning');
          commit();
        }
      );
    };
    area.addEventListener('pointerdown', onPointerDown);

    return () => {
      area.removeEventListener('wheel', onWheel);
      area.removeEventListener('pointerdown', onPointerDown);
      area.removeEventListener('dragover', onDragOver);
      area.removeEventListener('dragenter', onDragEnter);
      area.removeEventListener('dragleave', onDragLeave);
      area.removeEventListener('drop', onDrop);
      cancelAnimationFrame(rafId.current);
      clearTimeout(commitTimer.current);
      canvasController.current = null;
      document.body.classList.remove('box-selecting');
    };
  }, []);

  return (
    <div
      className={`canvas-area${dropHighlight ? ' drop-target' : ''}`}
      ref={areaRef}
      style={{
        background: canvasBaseColor,
        ...(canvasBackgroundImage
          ? { backgroundImage: `url("${canvasBackgroundImage}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
          : {})
      }}
    >
      {desks.map((desk) => {
        const isActive = desk.id === activeDeskId;
        const vp = desk.viewport;
        return (
          <div key={desk.id} className={`desk-layer${isActive ? ' active' : ''}`}>
            {/* Always-present, never-hidden hit layer for canvas-background
               clicks/marquee-select — the decorative grid lines below it
               fade via visibility:hidden at low zoom (cheap paint skip, see
               minorGridStyle/majorGridStyle), which would otherwise remove
               data-canvas-bg from hit-testing along with the visuals and
               silently break marquee-select whenever the minor grid was
               faded out. */}
            <div className="grid-bg-hitbox" data-canvas-bg />
            {canvasGridEnabled && (
              <>
                <div
                  className="grid-bg grid-bg-minor"
                  ref={(el) => {
                    (layerRefs.current[desk.id] ??= {
                      world: null,
                      gridMinor: null,
                      gridMajor: null
                    }).gridMinor = el;
                  }}
                  style={minorGridStyle(vp)}
                />
                <div
                  className="grid-bg grid-bg-major"
                  ref={(el) => {
                    (layerRefs.current[desk.id] ??= {
                      world: null,
                      gridMinor: null,
                      gridMajor: null
                    }).gridMajor = el;
                  }}
                  style={majorGridStyle(vp)}
                />
              </>
            )}
            <div
              className="world"
              ref={(el) => {
                (layerRefs.current[desk.id] ??= {
                  world: null,
                  gridMinor: null,
                  gridMajor: null
                }).world = el;
              }}
              style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` }}
            >
              <ArmyLinks desk={desk} />
              {desk.windows.map((win) => {
                const group = desk.groups.find((g) => g.id === win.groupId);
                return (
                  <AppWindow
                    key={win.id}
                    deskId={desk.id}
                    node={win}
                    groupColor={group?.color ?? null}
                    inArmy={!!group?.army}
                  />
                );
              })}
            </div>
            {isActive && desk.windows.length === 0 && (
              <div className="empty-hint">
                <div className="empty-hint-title">Don't be busy.</div>
                <div className="empty-hint-title">Be productive.</div>
              </div>
            )}
            {isActive && marquee && (
              <div
                className="marquee"
                style={{
                  left: marquee.x,
                  top: marquee.y,
                  width: marquee.w,
                  height: marquee.h
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
