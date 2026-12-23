import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PerfOverlay } from '../components/PerfOverlay';
import { api } from '../lib/api';
import type { OverlayView } from '../lib/types';

/** The same steps as .perf-small and .perf-large in the Guide. */
const SCALE = { small: 0.85, medium: 1, large: 1.25 };

/** The page inside the overlay's own window. The window takes the size of what is drawn. */
export function OverlayWindow() {
  const [view, setView] = useState<OverlayView | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const size = useRef('');
  useEffect(() => {
    const off = api.onOverlay(setView);
    api.overlayView().then(setView);
    return off;
  }, []);
  useLayoutEffect(() => {
    if (!view?.screen || !box.current) return;
    // The same text size as Couchbox itself on this screen: 1/120 of its width.
    document.documentElement.style.fontSize = view.screen / 120 / devicePixelRatio * SCALE[view.settings.size] + 'px';
    const { width, height } = box.current.getBoundingClientRect();
    const now = [Math.ceil(width * devicePixelRatio), Math.ceil(height * devicePixelRatio)];
    if (width && size.current !== now.join()) {
      size.current = now.join();
      api.overlaySize(now[0], now[1]);
    }
  });
  if (!view) return null;
  return <div ref={box} className="perf-box"><PerfOverlay {...view} /></div>;
}
