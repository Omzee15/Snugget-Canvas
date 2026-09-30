import { useEffect, useRef } from 'react';
import { useStore } from '../store';
import type { Desk, WindowNode } from '../types';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Output port on the source's right edge → input port on the target's left
// edge, as a horizontal-tangent cubic (the usual node-editor wire).
function wire(a: Rect, b: Rect) {
  const x1 = a.x + a.w;
  const y1 = a.y + a.h / 2;
  const x2 = b.x;
  const y2 = b.y + b.h / 2;
  const dx = Math.max(90, Math.abs(x2 - x1) / 2);
  const c1 = x1 + dx;
  const c2 = x2 - dx;
  return {
    d: `M ${x1} ${y1} C ${c1} ${y1}, ${c2} ${y2}, ${x2} ${y2}`,
    // Bezier point at t=0.5.
    mid: { x: 0.125 * x1 + 0.375 * c1 + 0.375 * c2 + 0.125 * x2, y: (y1 + y2) / 2 }
  };
}

const rectOf = (w: WindowNode): Rect => ({ x: w.x, y: w.y, w: w.w, h: w.h });

// Window drag/resize write left/top/width/height straight to the DOM and only
// commit to the store on release (see AppWindow.tsx) — read the live inline
// styles so wires follow along mid-drag.
function liveRect(world: Element, id: string): Rect | null {
  const el = world.querySelector(`[data-window-id="${id}"]`) as HTMLElement | null;
  if (!el) return null;
  return {
    x: parseFloat(el.style.left),
    y: parseFloat(el.style.top),
    w: parseFloat(el.style.width),
    h: parseFloat(el.style.height)
  };
}

// Rendered inside .world (so it shares the canvas pan/zoom transform), below
// every window. Draws each army's links, the link being dragged out of a
// port, and a dot travelling along a link whenever a message crosses it.
export function ArmyLinks({ desk }: { desk: Desk }) {
  const draft = useStore((s) => (s.armyLinkDraft?.deskId === desk.id ? s.armyLinkDraft : null));
  const pulses = useStore((s) => s.armyPulses);
  const svgRef = useRef<SVGSVGElement>(null);

  const byId = new Map(desk.windows.map((w) => [w.id, w]));
  const links = desk.groups.flatMap((g) =>
    (g.army?.links ?? [])
      .filter((l) => byId.has(l.from) && byId.has(l.to))
      .map((l) => ({ ...l, color: g.color, groupId: g.id }))
  );

  // While any drag is in flight (body.dragging, see drag.ts), re-derive every
  // wire from the live DOM each frame.
  useEffect(() => {
    const svg = svgRef.current;
    const world = svg?.closest('.world');
    if (!svg || !world) return;
    let raf = 0;
    const frame = () => {
      svg.querySelectorAll<SVGPathElement>('path[data-from]').forEach((path) => {
        const a = liveRect(world, path.dataset.from!);
        const b = liveRect(world, path.dataset.to!);
        if (!a || !b) return;
        const { d, mid } = wire(a, b);
        path.setAttribute('d', d);
        const handle = svg.querySelector(`[data-handle="${path.dataset.link}"]`);
        handle?.setAttribute('transform', `translate(${mid.x} ${mid.y})`);
      });
      raf = requestAnimationFrame(frame);
    };
    const sync = () => {
      const dragging = document.body.classList.contains('dragging');
      if (dragging && !raf) raf = requestAnimationFrame(frame);
      if (!dragging && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  if (links.length === 0 && !draft) return null;

  const draftFrom = draft ? byId.get(draft.fromId) : undefined;

  return (
    <svg ref={svgRef} className="army-links">
      <defs>
        {links.map((l) => (
          <marker
            key={l.id}
            id={`army-arrow-${l.id}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill={l.color} />
          </marker>
        ))}
      </defs>
      {links.map((l) => {
        const { d, mid } = wire(rectOf(byId.get(l.from)!), rectOf(byId.get(l.to)!));
        return (
          <g key={l.id}>
            <path
              id={`army-link-${l.id}`}
              data-link={l.id}
              data-from={l.from}
              data-to={l.to}
              className="army-link"
              d={d}
              stroke={l.color}
              markerEnd={`url(#army-arrow-${l.id})`}
            />
            <g
              className="army-link-handle"
              data-handle={l.id}
              transform={`translate(${mid.x} ${mid.y})`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => useStore.getState().removeArmyLink(desk.id, l.groupId, l.id)}
            >
              <title>Remove link</title>
              <circle r="11" stroke={l.color} />
              <path d="M -4 -4 L 4 4 M 4 -4 L -4 4" />
            </g>
          </g>
        );
      })}
      {pulses.map((p) => {
        const forward = links.find((l) => l.from === p.from && l.to === p.to);
        const backward = forward ? null : links.find((l) => l.from === p.to && l.to === p.from);
        const link = forward ?? backward;
        if (!link) return null;
        return (
          <circle key={p.id} r="7" className="army-pulse" fill={link.color}>
            <animateMotion
              dur="1.2s"
              fill="freeze"
              keyPoints={forward ? '0;1' : '1;0'}
              keyTimes="0;1"
              calcMode="linear"
            >
              <mpath href={`#army-link-${link.id}`} />
            </animateMotion>
          </circle>
        );
      })}
      {draft && draftFrom && (
        <path
          className="army-link army-link-draft"
          d={wire(rectOf(draftFrom), { x: draft.x, y: draft.y, w: 0, h: 0 }).d}
        />
      )}
    </svg>
  );
}
