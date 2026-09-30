// Curated grid arrangements for the "Window group" feature — a handful of
// sensible tilings per group size (like a macOS/Windows snap-layout picker),
// not an exhaustive enumeration of every way to partition a rectangle. Pure
// data/geometry, no store/React dependency (same standalone-helper style as
// keybindings.ts/presetIcons.tsx) — src/apps.ts turns a chosen layout into
// real WindowNodes.
export interface GridCell {
  // Fractional rect within the desktop area, each in [0, 1].
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GridLayout {
  id: string;
  // cells[i] is where window i (in creation order) goes — length always
  // equals the group size this layout belongs to.
  cells: GridCell[];
}

const evenColumns = (n: number): GridCell[] =>
  Array.from({ length: n }, (_, i) => ({ x: i / n, y: 0, w: 1 / n, h: 1 }));

const evenRows = (n: number): GridCell[] =>
  Array.from({ length: n }, (_, i) => ({ x: 0, y: i / n, w: 1, h: 1 / n }));

export const GRID_LAYOUTS: Record<number, GridLayout[]> = {
  2: [
    { id: '2-columns', cells: evenColumns(2) },
    { id: '2-rows', cells: evenRows(2) }
  ],
  3: [
    { id: '3-columns', cells: evenColumns(3) },
    {
      // Top row full-width, two columns below.
      id: '3-top-1-bottom-2',
      cells: [
        { x: 0, y: 0, w: 1, h: 0.5 },
        { x: 0, y: 0.5, w: 0.5, h: 0.5 },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }
      ]
    },
    {
      // Left column full-height, right column split top/bottom.
      id: '3-left-1-right-2',
      cells: [
        { x: 0, y: 0, w: 0.5, h: 1 },
        { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }
      ]
    }
  ],
  4: [
    {
      id: '4-grid-2x2',
      cells: [
        { x: 0, y: 0, w: 0.5, h: 0.5 },
        { x: 0.5, y: 0, w: 0.5, h: 0.5 },
        { x: 0, y: 0.5, w: 0.5, h: 0.5 },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }
      ]
    },
    { id: '4-columns', cells: evenColumns(4) },
    {
      // One large column on the left, three stacked on the right.
      id: '4-left-1-right-3',
      cells: [
        { x: 0, y: 0, w: 0.5, h: 1 },
        { x: 0.5, y: 0, w: 0.5, h: 1 / 3 },
        { x: 0.5, y: 1 / 3, w: 0.5, h: 1 / 3 },
        { x: 0.5, y: 2 / 3, w: 0.5, h: 1 / 3 }
      ]
    },
    { id: '4-rows', cells: evenRows(4) }
  ],
  5: [
    {
      // 2x2 grid on top (each cell 0-0.4 in height), one full-width strip
      // along the bottom (0.4-1 in height, taller to balance the split).
      id: '5-grid-2x2-plus-strip',
      cells: [
        { x: 0, y: 0, w: 0.5, h: 0.4 },
        { x: 0.5, y: 0, w: 0.5, h: 0.4 },
        { x: 0, y: 0.4, w: 0.5, h: 0.4 },
        { x: 0.5, y: 0.4, w: 0.5, h: 0.4 },
        { x: 0, y: 0.8, w: 1, h: 0.2 }
      ]
    },
    {
      // One full-height column on the left, a 2x2 grid filling the rest.
      id: '5-left-1-right-2x2',
      cells: [
        { x: 0, y: 0, w: 1 / 3, h: 1 },
        { x: 1 / 3, y: 0, w: 1 / 3, h: 0.5 },
        { x: 2 / 3, y: 0, w: 1 / 3, h: 0.5 },
        { x: 1 / 3, y: 0.5, w: 1 / 3, h: 0.5 },
        { x: 2 / 3, y: 0.5, w: 1 / 3, h: 0.5 }
      ]
    },
    { id: '5-columns', cells: evenColumns(5) }
  ],
  6: [
    {
      // 2 rows x 3 columns.
      id: '6-grid-2x3',
      cells: [0, 1].flatMap((row) =>
        [0, 1, 2].map((col) => ({ x: col / 3, y: row / 2, w: 1 / 3, h: 0.5 }))
      )
    },
    {
      // 3 rows x 2 columns.
      id: '6-grid-3x2',
      cells: [0, 1, 2].flatMap((row) =>
        [0, 1].map((col) => ({ x: col / 2, y: row / 3, w: 0.5, h: 1 / 3 }))
      )
    },
    { id: '6-columns', cells: evenColumns(6) }
  ]
};
