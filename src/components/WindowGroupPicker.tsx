import { useState } from 'react';
import { createWindowGroup } from '../apps';
import { GRID_LAYOUTS } from '../gridLayouts';
import type { GridLayout } from '../gridLayouts';
import { useStore } from '../store';

const SIZES = [2, 3, 4, 5, 6];

// Miniature, faithful preview of a layout — one absolutely-positioned div per
// cell, using the exact same fractional x/y/w/h that createWindowGroup (in
// apps.ts) turns into real window positions/sizes.
function LayoutThumb({ layout }: { layout: GridLayout }) {
  return (
    <div className="window-group-thumb">
      {layout.cells.map((cell, i) => (
        <div
          key={i}
          className="window-group-thumb-cell"
          style={{
            left: `${cell.x * 100}%`,
            top: `${cell.y * 100}%`,
            width: `${cell.w * 100}%`,
            height: `${cell.h * 100}%`
          }}
        />
      ))}
    </div>
  );
}

// Two-step popover opened from the "Window group" Apps tile: pick a group
// size (2-6), then pick one of that size's curated tiling arrangements
// (GRID_LAYOUTS) — picking one creates that many blank windows tiling the
// current viewport, all tied together via the existing Group mechanism.
export function WindowGroupPicker() {
  const worldPos = useStore((s) => s.windowGroupPickerWorldPos);
  const [size, setSize] = useState<number | null>(null);

  const close = () => {
    useStore.getState().closeWindowGroupPicker();
    setSize(null);
  };

  const pick = (layout: GridLayout) => {
    createWindowGroup(layout, worldPos ?? undefined);
    close();
  };

  return (
    <div className="palette-overlay" onPointerDown={close}>
      <div className="kb-settings window-group-picker" onPointerDown={(e) => e.stopPropagation()}>
        <div className="kb-settings-header">
          <h2>Window group</h2>
          <div className="kb-settings-header-actions">
            <button className="kb-close" onClick={close} title="Close">
              ×
            </button>
          </div>
        </div>
        <div className="kb-settings-body">
          {size === null ? (
            <div className="kb-group">
              <div className="kb-group-title">How many windows?</div>
              <div className="window-group-size-row">
                {SIZES.map((n) => (
                  <button key={n} className="window-group-size-btn" onClick={() => setSize(n)}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="kb-group">
              <div className="window-group-layout-header">
                <button className="window-group-back" onClick={() => setSize(null)}>
                  ‹ Back
                </button>
                <div className="kb-group-title">Choose a layout for {size} windows</div>
              </div>
              <div className="window-group-layouts">
                {GRID_LAYOUTS[size].map((layout) => (
                  <button
                    key={layout.id}
                    className="window-group-layout-btn"
                    onClick={() => pick(layout)}
                  >
                    <LayoutThumb layout={layout} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
