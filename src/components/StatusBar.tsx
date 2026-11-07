import { useEffect, useState } from 'react';
import { snugget } from '../bridge';
import type { MemoryInfo } from '../types';

const toGB = (bytes: number) => bytes / 1024 ** 3;

export function StatusBar() {
  const [mem, setMem] = useState<MemoryInfo | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const m = await snugget.getMemory();
        if (alive) setMem(m);
      } catch {
        /* ignore polling errors */
      }
    };
    tick();
    const interval = setInterval(tick, 3000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, []);

  let content;
  if (mem) {
    content = (
      <>
        <span className="statusbar-label">Snugget</span>
        <span>{toGB(mem.appBytes).toFixed(1)} GB</span>
      </>
    );
  } else {
    content = <span className="statusbar-label">Activity monitor available in the desktop app</span>;
  }

  return (
    <div className="statusbar">
      <span className="statusbar-title">Activity</span>
      {content}
    </div>
  );
}
