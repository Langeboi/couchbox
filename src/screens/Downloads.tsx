import { useEffect, useRef, useState } from 'react';
import { Hint } from '../components/common';
import { api } from '../lib/api';
import type { Transfer } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { sound } from '../lib/sound';

function bytes(n: number) {
  return n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(1) + ' MB';
}

type Sample = { at: number; bytes: number };
type History = Map<string, Sample[]>;

// Keep samples across selection changes. Manifest writes are irregular, so plot
// elapsed time and use an average over the observed interval for the estimate.
function sample(old: History, items: Transfer[]) {
  const now = performance.now();
  const next: History = new Map();
  for (const { id, phase, done, total } of items) {
    if (phase !== 'Downloading' || done === null || !total) continue;
    const key = id + '/' + total;
    const history = old.get(key) || [];
    const last = history.at(-1);
    const point = { at: now, bytes: done };
    if (!last || done < last.bytes || now - last.at > 60000) next.set(key, [point]);
    else if (done !== last.bytes) next.set(key, [...history.slice(-39), point]);
    else next.set(key, history);
  }
  return next;
}

function Graph({ points, total }: { points: Sample[]; total: number }) {
  const first = points[0];
  const last = points.at(-1);
  if (!last || points.length < 2 || last.bytes >= total)
    return <p className="muted">Waiting for Steam to report new bytes…</p>;
  const elapsed = last.at - first.at;
  const avg = (last.bytes - first.bytes) * 1000 / elapsed;
  const seconds = Math.ceil((total - last.bytes) / avg);
  const rates = points.slice(1).map((s, i) => (s.bytes - points[i].bytes) * 1000 / Math.max(1, s.at - points[i].at));
  const peak = Math.max(...rates);
  const path = rates.map((r, i) => {
    const x = (points[i + 1].at - first.at) * 800 / elapsed;
    return 'V' + (156 - r * 141 / peak) + 'H' + x;
  }).join(' ');
  return <div className="graph">
    <div className="transfer-line">
      <span>Average <b>{bytes(avg)}/s</b></span>
      <span>Peak <b>{bytes(peak)}/s</b></span>
      <span>Estimated <b>{seconds > 60 ? Math.ceil(seconds / 60) + ' min' : seconds + ' sec'} left</b></span>
    </div>
    <svg viewBox="0 0 800 160" preserveAspectRatio="none" aria-label="Estimated Steam throughput">
      <defs><linearGradient id="fill" x2="0" y2="1"><stop stopColor="#73f5cf" stopOpacity=".4"/><stop offset="1" stopColor="#73f5cf" stopOpacity=".02"/></linearGradient></defs>
      <path d="M0 16H800M0 63H800M0 110H800M0 157H800" stroke="#ffffff25"/>
      <path d={'M0 156' + path + 'V156Z'} fill="url(#fill)" />
      <path d={'M0 156' + path} fill="none" stroke="#73f5cf" strokeWidth="3" strokeLinejoin="round"/>
    </svg>
    <div className="transfer-line muted"><span>{Math.round(elapsed / 1000)} seconds ago</span><span>Latest sample</span></div>
  </div>;
}

function Details({ item, history }: { item: Transfer; history: History }) {
  const { id, name, phase, done, total } = item;
  const percent = total && done !== null ? Math.floor(100 * done / total) : null;
  const queued = phase === 'Queued';
  return <section className="transfer">
    <div className="transfer-line">
      <span>{id.startsWith('steam-') ? 'Steam' : 'Couchbox'} · {phase}</span>
      {percent !== null && <span>{percent}% {id === 'igdb' ? 'complete' : 'downloaded'}</span>}
    </div>
    <h2>{name}</h2>
    {!queued && <div className="track" role="progressbar" aria-label={name} aria-valuenow={percent ?? undefined}>
      <div className={phase === 'Paused' ? 'paused' : percent === null ? 'indeterminate' : 'moving'} style={{ width: (percent ?? (phase === 'Paused' ? 0 : 30)) + '%' }} />
    </div>}
    <div className="muted">{total && done !== null
      ? id === 'igdb' ? done + ' of ' + total + ' games' : bytes(done) + ' of ' + bytes(total)
      : queued ? 'Choose Download next to move this game to the front of the artwork queue.' : 'Size unavailable'}</div>
    {phase === 'Downloading' && total !== null && done !== null && <Graph points={history.get(id + '/' + total) || []} total={total} />}
    {id === 'igdb' && <p className="muted">Pause or cancel after the current game. Downloaded images stay in your library.</p>}
  </section>;
}

export function Downloads({ onClose }: { onClose(): void }) {
  const [items, setItems] = useState<Transfer[] | null>(null);
  const [history, setHistory] = useState<History>(new Map());
  const [error, setError] = useState('');
  const [selection, select] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [revision, refresh] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const count = items?.length || 0;
  const index = Math.max(0, items?.findIndex(i => i.id === selection) ?? 0);
  const current = items?.[index];
  const start = Math.max(0, index - 6);
  const action = current?.id === 'igdb' ? (current.phase === 'Paused' ? 'Resume' : 'Pause') :
    current?.phase === 'Queued' ? 'Download next' : 'Manage in Steam';

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await api.downloads();
        if (!closed) {
          setItems(next);
          setHistory(prev => sample(prev, next));
          setError('');
        }
      } catch { if (!closed) setError('Unable to refresh downloads. Retrying…'); }
      if (!closed) timer = setTimeout(poll, 2000);
    }
    poll();
    return () => { closed = true; clearTimeout(timer); };
  }, [revision]);
  useEffect(() => {
    list.current?.children[index - start]?.scrollIntoView({ block: 'nearest' });
    setConfirm(false);
    if (current) select(current.id);
  }, [index, count, current?.id, start]);

  async function control(cmd: 'toggle' | 'cancel' | 'next' | 'steam') {
    try {
      await api.queue(cmd, current?.id);
      if (cmd === 'next') select('igdb');
      refresh(n => n + 1);
    } catch { setError('Could not perform this action. Check the launcher.'); }
  }

  useLayer(a => {
    if (confirm) {
      if (a === 'confirm' && current?.id === 'igdb') control('cancel');
      setConfirm(false);
      return;
    }
    if (a === 'back') { sound.back(); onClose(); }
    else if (a === 'up' || a === 'down' || a === 'pageUp' || a === 'pageDown') {
      const offset = { up: -1, down: 1, pageUp: -6, pageDown: 6 }[a];
      const next = items?.[Math.max(0, Math.min(count - 1, index + offset))];
      if (next) { sound.move(); select(next.id); }
    } else if (a === 'confirm' && current) {
      control(current.id === 'igdb' ? 'toggle' : current.phase === 'Queued' ? 'next' : 'steam');
    } else if (a === 'options' && current?.id === 'igdb') setConfirm(true);
  });

  return <div className="overlay page downloads">
    <h1 className="page-title">Downloads</h1>
    <p className="muted">Steam reports progress periodically. Speeds and time remaining are estimates.</p>
    {error && <p role="alert">{error}</p>}
    {!items ? <h2>Checking downloads…</h2> :
      !current ? <div className="empty"><h2>No active downloads reported</h2><p className="muted">Steam updates and Couchbox artwork downloads appear here.</p></div> :
      <div className="queue-body">
        <Details key={current.id} item={current} history={history} />
        <aside>
          <div className="transfer-line"><span>Queue</span><span>{index + 1} / {count}</span></div>
          <div className="transfer-list" ref={list}>
            {items.slice(start, start + 14).map((t, i) =>
              <div className={'queue-row' + (i + start === index ? ' selected' : '')} key={t.id}>
                <span>{t.name}</span><small>{t.phase}</small>
              </div>)}
          </div>
        </aside>
      </div>}
    {confirm && <div className="overlay modal-wrap"><div className="modal"><h2>Cancel artwork queue?</h2>
      <Hint btn="a" label="Cancel queue" /> <Hint btn="b" label="Keep downloading" /></div></div>}
    <footer className="hints">
      {current && <Hint btn="a" label={action} />}
      {current?.id === 'igdb' && <Hint btn="x" label="Cancel queue" />}
      <Hint btn="b" label="Back" />
    </footer>
  </div>;
}
