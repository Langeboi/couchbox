import { useEffect, useState } from 'react';

// Average colour of a cover, used only as a faint tint behind the grey UI.
const cache = new Map<string, string>();

function average(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 12;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, 12, 12);
        const d = ctx.getImageData(0, 0, 12, 12).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          // Skip near-black and near-white pixels so the tint reflects the art, not borders.
          const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
          if (l < 25 || l > 235) continue;
          r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
        }
        resolve(n ? `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})` : null);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function useCoverColor(src: string | null | undefined, fallback: string): string {
  const [color, setColor] = useState(() => (src && cache.get(src)) || fallback);
  useEffect(() => {
    if (!src) { setColor(fallback); return; }
    const hit = cache.get(src);
    if (hit) { setColor(hit); return; }
    let live = true;
    average(src).then((c) => { const v = c || fallback; cache.set(src, v); if (live) setColor(v); });
    return () => { live = false; };
  }, [src, fallback]);
  return color;
}
