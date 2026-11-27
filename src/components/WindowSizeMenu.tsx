import { useEffect, useRef, useState, type RefObject } from 'react';
import { useStore } from '../store';
import type { WindowNode } from '../types';

// Device viewports in CSS pixels: a current phone, a tablet in portrait and
// a large laptop at its default scaled resolution.
const SIZES = [
  { id: 'mobile', label: 'Mobile phone', w: 402, h: 874 },
  { id: 'tablet', label: 'Tablet', w: 820, h: 1180 },
  { id: 'desktop', label: 'Desktop', w: 1728, h: 1117 }
] as const;

interface Props {
  deskId: string;
  node: WindowNode;
  // The whole window element, to measure the titlebar/border around its
  // content so the *content* (e.g. the page in a browser) gets the exact size.
  rootRef: RefObject<HTMLDivElement | null>;
}

// Titlebar button left of × : resizes the window to a phone, tablet or
// desktop viewport, keeping its top-left corner where it is.
export function WindowSizeMenu({ deskId, node, rootRef }: Props) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // Width/height the window adds around its content (offset sizes are
  // unaffected by the canvas zoom transform).
  const chrome = () => {
    const root = rootRef.current;
    const content = root?.querySelector<HTMLElement>('.window-content');
    if (!root || !content) return { w: 0, h: 0 };
    return { w: root.offsetWidth - content.offsetWidth, h: root.offsetHeight - content.offsetHeight };
  };

  const current = (() => {
    const c = chrome();
    return SIZES.find((s) => s.w + c.w === node.w && s.h + c.h === node.h)?.id;
  })();

  const apply = (size: (typeof SIZES)[number]) => {
    const c = chrome();
    useStore.getState().updateWindow(deskId, node.id, { w: size.w + c.w, h: size.h + c.h });
    setOpen(false);
  };

  return (
    <div className="window-size" ref={menuRef} onPointerDown={(e) => e.stopPropagation()}>
      <button
        className={`title-size${open ? ' open' : ''}`}
        title="Resize to a device size"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="4" width="14" height="10" rx="1.5" />
          <path d="M6 18h6" />
          <rect x="15" y="9" width="7" height="12" rx="1.5" />
        </svg>
      </button>
      {open && (
        <div className="window-size-menu">
          {SIZES.map((s) => (
            <button
              key={s.id}
              className={`window-size-item${current === s.id ? ' active' : ''}`}
              onClick={() => apply(s)}
            >
              <span>{s.label}</span>
              <span className="window-size-dims">
                {s.w} × {s.h}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
