import { useEffect, useRef, useState } from 'react';
import { openApp } from '../apps';
import { BUILTIN_ICON, openBuiltin } from '../builtinApps';
import { FallbackIcon } from '../icons';
import { PRESET_ICONS } from '../presetIcons';
import { useStore } from '../store';
import type { Favorite } from '../types';

// How long the dock lingers after the cursor leaves the bottom edge.
const HIDE_DELAY_MS = 2000;

// Anything matching this counts as "near the bottom": the thin hot strip at
// the canvas's bottom edge, the status bar under it, and the dock itself.
const BOTTOM_ZONE = '.dock-hotzone, .dock, .statusbar';

const openFavorite = (fav: Favorite) => {
  if (fav.builtin) openBuiltin(fav.builtin);
  else openApp(fav.url);
};

// Auto-hiding favourites dock along the bottom of the canvas. Webviews
// swallow pointer events, so a window-level pointermove can't see the cursor
// once it's over a screen — the transparent .dock-hotzone strip sits above
// the windows at the bottom edge to catch it there instead.
export function Dock() {
  const favorites = useStore((s) => s.favorites);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef<number | null>(null);

  const cancelHide = () => {
    if (hideTimer.current !== null) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };

  const show = () => {
    cancelHide();
    setVisible(true);
  };

  // Doesn't restart an already-pending timer, so continuous pointermoves
  // elsewhere still hide the dock HIDE_DELAY_MS after the cursor first left.
  const scheduleHide = () => {
    if (hideTimer.current !== null) return;
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null;
      setVisible(false);
    }, HIDE_DELAY_MS);
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const inZone = e.target instanceof Element && e.target.closest(BOTTOM_ZONE);
      if (inZone) show();
      else scheduleHide();
    };
    // Cursor left the app window entirely (e.g. off the bottom of the screen).
    const onLeave = () => scheduleHide();
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('mouseleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      cancelHide();
    };
  }, []);

  return (
    <>
      <div className="dock-hotzone" onPointerEnter={show} onPointerLeave={scheduleHide} />
      <div
        className={`dock${visible ? ' visible' : ''}`}
        onPointerEnter={show}
        onPointerLeave={scheduleHide}
      >
        {favorites.length === 0 && (
          <span className="dock-empty">Star apps in the palette to pin them here</span>
        )}
        {favorites.map((fav) => (
          <button
            key={fav.url}
            className="dock-item"
            title={fav.name}
            onClick={() => openFavorite(fav)}
          >
            {(fav.builtin && BUILTIN_ICON[fav.builtin]) ??
              PRESET_ICONS[fav.url] ?? <FallbackIcon name={fav.name} />}
          </button>
        ))}
        <span className="dock-sep" />
        <button
          className="dock-item dock-add"
          title="Open the app palette"
          onClick={() => useStore.getState().setPaletteOpen(true)}
        >
          +
        </button>
      </div>
    </>
  );
}
