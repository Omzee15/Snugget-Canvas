import { useEffect, useState } from 'react';
import { useStore } from '../store';

// The brief pill at the bottom of the canvas confirming a quiet action, like
// copying or pasting windows (see showCanvasHint in store.ts).
export function CanvasHint() {
  const hint = useStore((s) => s.canvasHint);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!hint) return;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 2600);
    return () => clearTimeout(timer);
  }, [hint]);

  if (!hint || !visible) return null;
  return <div className="canvas-hint">{hint.text}</div>;
}
