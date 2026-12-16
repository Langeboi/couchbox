import { useEffect, useRef, useState } from 'react';
import { Hint } from '../components/common';
import { api } from '../lib/api';
import type { Transfer } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { sound } from '../lib/sound';

function bytes(n: number) {
  return n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(1) + ' MB';
}

// Manifests may be unchanged for several polls. Only estimate throughput
// between observed changes, and discard stale samples or counter resets.
function Rate({ done, total }: { done: number; total: number }) {
  const [history, update] = useState<{ at: number; bytes: number }[]>([]);
  useEffect(() => {
    const sample = { at: performance.now(), bytes: done };
    update(prev => {
      const last = prev.at(-1);
      return last && last.bytes < done && sample.at - last.at < 60000 ? [...prev.slice(-19), sample] : [sample];
    });
    const timer = setTimeout(() => update([]), 60000);
    return () => clearTimeout(timer);
  }, [done]);
  if (history.length < 2 || done >= total) return null;
  const first = history[0];
  const last = history[history.length - 1];
  const avg = (last.bytes - first.bytes) * 1000 / (last.at - first.at);
  if (!Number.isFinite(avg) || avg <= 0) return null;
  const minutes = Math.ceil((total - done) / avg / 60);
  const rates = history.slice(1).map((s, i) => (s.bytes - history[i].bytes) / Math.max(1, s.at - history[i].at));
  const peak = Math.max(...rates);
  return <div className="rate">
    <span className="samples" aria-hidden>{rates.map((r, i) => <i key={i} style={{ height: Math.max(4, 100 * r / peak) + '%' }} />)}</span>
    Estimated {bytes(avg)}/s · {minutes} min left
  </div>;
}

export function Downloads({ onClose }: { onClose(): void }) {
  const [items, setItems] = useState<Transfer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selection, select] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const count = items?.length || 0;
  const index = Math.max(0, Math.min(selection, count - 1));
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await api.downloads();
        if (!closed) { setItems(next); setFailed(false); }
      } catch { if (!closed) setFailed(true); }
      if (!closed) timer = setTimeout(refresh, 2000);
    }
    refresh();
    return () => { closed = true; clearTimeout(timer); };
  }, []);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index, count]);
  useLayer(a => {
    if (a === 'back') { sound.back(); onClose(); }
    if (a === 'up' && index > 0) { sound.move(); select(index - 1); }
    if (a === 'down' && index + 1 < count) { sound.move(); select(index + 1); }
  });

  return (
    <div className="overlay page downloads">
      <h1 className="page-title">Downloads</h1>
      <p className="muted">Steam reports progress periodically. Manage game downloads in each launcher.</p>
      {failed ? <h2>Unable to refresh downloads. Retrying…</h2> :
        !items ? <h2>Checking downloads…</h2> :
        !count ? <div className="empty"><h2>No active downloads reported</h2><p className="muted">Steam updates and Couchbox artwork downloads appear here.</p></div> :
        <div className="transfer-list" ref={list}>
          {items.map(({ id, name, phase, done, total }, i) => {
            const percent = total && done !== null ? Math.floor(100 * done / total) : null;
            return <section className={'transfer' + (i === index ? ' selected' : '')} key={id}>
              <div className="transfer-line">
                <span>{id === 'igdb' ? 'Couchbox' : 'Steam'} · {phase}</span>
                {percent !== null && <span>{percent}% {id === 'igdb' ? 'complete' : 'downloaded'}</span>}
              </div>
              <h2>{name}</h2>
              <div className="track" role="progressbar" aria-label={name} aria-valuenow={percent ?? undefined}>
                <div className={phase === 'Paused' ? 'paused' : percent === null ? 'indeterminate' : 'moving'} style={{ width: (percent ?? (phase === 'Paused' ? 0 : 30)) + '%' }} />
              </div>
              <div className="transfer-line"><span className="muted">{total && done !== null
                ? id === 'igdb' ? done + ' of ' + total + ' games' : bytes(done) + ' of ' + bytes(total)
                : 'Size unavailable'}</span>
                {phase === 'Downloading' && total !== null && done !== null && <Rate key={total} done={done} total={total} />}
              </div>
            </section>;
          })}
        </div>}
      <footer className="hints"><Hint btn="b" label="Back" /></footer>
    </div>
  );
}
