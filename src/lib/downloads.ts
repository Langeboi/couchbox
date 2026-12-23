import { useEffect, useState } from 'react';
import { api } from './api';
import type { Transfer } from './types';

export interface Sample { at: number; bytes: number }
export interface Downloads {
  /** Null until the first answer. */
  items: Transfer[] | null;
  history: Map<string, Sample[]>;
  failed: boolean;
}

// Home's widget and the Downloads screen share one set of samples, so the graph
// already has a past when the screen opens.
let now: Downloads = { items: null, history: new Map(), failed: false };
const watchers = new Set<(d: Downloads) => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let asking = false;
let again = false;

const key = (t: Transfer) => t.id + '/' + t.total;

// Manifest writes are irregular, so keep when each new byte count was seen.
function sample(old: Downloads['history'], items: Transfer[]) {
  const at = performance.now();
  const next: Downloads['history'] = new Map();
  for (const t of items) {
    if (t.phase !== 'Downloading' || t.done === null || !t.total) continue;
    const history = old.get(key(t)) || [];
    const last = history.at(-1);
    const point = { at, bytes: t.done };
    if (!last || t.done < last.bytes || at - last.at > 60000) next.set(key(t), [point]);
    else if (t.done !== last.bytes) next.set(key(t), [...history.slice(-39), point]);
    else next.set(key(t), history);
  }
  return next;
}

/** Asks right away, then keeps asking for as long as something is watching. */
export async function refreshDownloads() {
  if (asking) { again = true; return; }
  asking = true;
  clearTimeout(timer);
  // Leave the drives alone while a game has the screen.
  if (document.hasFocus() || !now.items) {
    try {
      const items = await api.downloads();
      now = { items, history: sample(now.history, items), failed: false };
    } catch { now = { ...now, failed: true }; }
    watchers.forEach(w => w(now));
  }
  asking = false;
  if (!watchers.size) return;
  if (again) { again = false; refreshDownloads(); }
  else timer = setTimeout(refreshDownloads, now.items?.length || now.failed ? 2000 : 10000);
}
window.addEventListener('focus', () => { if (watchers.size) refreshDownloads(); });

export function useDownloads(): Downloads {
  const [value, set] = useState(now);
  useEffect(() => {
    watchers.add(set);
    refreshDownloads();
    return () => { watchers.delete(set); if (!watchers.size) clearTimeout(timer); };
  }, []);
  return value;
}

/** Exact progress, for bars. */
export const progress = (t: Transfer) => t.total && t.done !== null ? 100 * t.done / t.total : null;
/** Whole percent, rounded down so an unfinished download never reads 100%. */
export const percent = (t: Transfer) => { const p = progress(t); return p === null ? null : Math.floor(p); };

export interface Speed { average: number; peak: number; seconds: number; rates: { at: number; rate: number }[]; span: number }

/** Null until Steam has reported two different byte counts. */
export function speed({ history }: Downloads, t: Transfer): Speed | null {
  const points = history.get(key(t)) || [];
  const first = points[0];
  const last = points.at(-1);
  if (!last || points.length < 2 || !t.total || last.bytes >= t.total) return null;
  const span = last.at - first.at;
  const average = (last.bytes - first.bytes) * 1000 / span;
  const rates = points.slice(1).map((s, i) => ({ at: (s.at - first.at) / span, rate: (s.bytes - points[i].bytes) * 1000 / Math.max(1, s.at - points[i].at) }));
  return { average, rates, span, peak: Math.max(...rates.map(r => r.rate)), seconds: Math.ceil((t.total - last.bytes) / average) };
}

export const formatBytes = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + ' MB';
export function formatLeft(seconds: number) {
  if (seconds <= 60) return seconds + ' sec';
  const min = Math.ceil(seconds / 60);
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + min % 60 + ' min';
}

/** The one worth showing on Home: what is moving now, before anything that waits. */
export function mainDownload(items: Transfer[] | null) {
  const rank = (t: Transfer) => t.phase === 'Downloading' ? 0 : t.phase === 'Queued' ? 4 : t.phase === 'Paused' ? 3 : t.id === 'igdb' ? 2 : 1;
  return items?.length ? items.reduce((best, t) => rank(t) < rank(best) ? t : best) : undefined;
}
