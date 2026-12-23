import { useEffect, useRef, useState } from 'react';
import { Hint, NavIcon } from '../components/common';
import { artOf, FillCover, fillOf, isArtwork } from '../components/Transfer';
import { api } from '../lib/api';
import { useCoverColor } from '../lib/color';
import { type Downloads as Feed, formatBytes, formatLeft, percent, progress, refreshDownloads, speed, type Speed, useDownloads } from '../lib/downloads';
import type { Game, Transfer } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { closeOutside, wheel } from '../lib/mouse';
import { sound } from '../lib/sound';

/** Speed over the time observed. Flat at each sample, so the curve never shows a speed that wasn't seen. */
function Graph({ value }: { value: Speed }) {
  const points = [{ at: 0, rate: value.rates[0].rate }, ...value.rates].map(r => ({ x: r.at * 800, y: 154 - r.rate * 138 / value.peak }));
  const line = points.map(({ x, y }, i) => {
    if (!i) return `M${x} ${y}`;
    const from = points[i - 1];
    const mid = (from.x + x) / 2;
    return `C${mid} ${from.y} ${mid} ${y} ${x} ${y}`;
  }).join('');
  return <div className="dl-graph">
    <div className="dl-plot"><svg viewBox="0 0 800 160" preserveAspectRatio="none" role="img" aria-label="Estimated download speed">
      <defs><linearGradient id="dl-fill" x2="0" y2="1"><stop stopColor="var(--tint)" stopOpacity=".42" /><stop offset="1" stopColor="var(--tint)" stopOpacity="0" /></linearGradient></defs>
      <path d={line + 'V160H0Z'} fill="url(#dl-fill)" />
      <path d={line} fill="none" stroke="var(--tint)" strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
    <i style={{ top: points.at(-1)!.y / 1.6 + '%' }} /></div>
    <div className="dl-line"><small>{Math.round(value.span / 1000)} seconds ago</small><small>Latest</small></div>
  </div>;
}

function Details({ item, feed, game }: { item: Transfer; feed: Feed; game?: Game }) {
  const { id, name, phase, done, total } = item;
  const [noLogo, setNoLogo] = useState(false);
  const pct = percent(item);
  const art = artOf(item, game);
  const artwork = isArtwork(item);
  const moving = phase === 'Downloading';
  const rate = moving ? speed(feed, item) : null;
  return <section className="dl-now">
    <div className="dl-top">
      <FillCover src={art.cover} name={name} fill={fillOf(item)} moving={moving} />
      <div className="dl-title">
        <span className="dl-source">{artwork ? 'Artwork' : 'Steam'} · {id === 'igdb' && phase !== 'Paused' ? 'Getting game info' : phase}</span>
        {art.logo && !noLogo ? <img className="dl-logo" src={art.logo} alt={name} onError={() => setNoLogo(true)} /> : <h2>{name}</h2>}
        {pct !== null && <div className="dl-percent">{pct}<sup>%</sup></div>}
        <span className="dl-size">{total && done !== null
          ? id === 'igdb' ? `${done} of ${total} games` : `${formatBytes(done)} of ${formatBytes(total)}`
          : phase === 'Queued' ? 'Waiting for its turn' : 'Size not reported'}</span>
      </div>
    </div>
    {phase !== 'Queued' && <div className="dl-bar" role="progressbar" aria-label={name} aria-valuenow={pct ?? undefined}>
      <i className={phase === 'Paused' ? 'paused' : pct === null ? 'waiting' : 'moving'} style={{ width: (progress(item) ?? (phase === 'Paused' ? 0 : 30)) + '%' }} />
    </div>}
    {rate && <>
      <div className="dl-stats">
        <span><small>Average speed</small>{formatBytes(rate.average)}/s</span>
        <span><small>Peak</small>{formatBytes(rate.peak)}/s</span>
        <span><small>Time left</small>About {formatLeft(rate.seconds)}</span>
      </div>
      <Graph value={rate} />
    </>}
    {moving && !rate && <p className="dl-note">Waiting for Steam to report new bytes…</p>}
    {id === 'igdb' && <p className="dl-note">Pause and cancel take effect after the current game. Artwork you already have stays in your library.</p>}
    {phase === 'Queued' && <p className="dl-note">Choose Download next to move this game to the front of the artwork queue.</p>}
  </section>;
}

export function Downloads({ games, onClose }: { games: Game[]; onClose(): void }) {
  const feed = useDownloads();
  const { items } = feed;
  const [error, setError] = useState('');
  const [selection, select] = useState('');
  const [confirm, setConfirm] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const count = items?.length || 0;
  const index = Math.max(0, items?.findIndex(i => i.id === selection) ?? 0);
  const current = items?.[index];
  const start = Math.max(0, index - 6);
  const action = current?.id === 'igdb' ? (current.phase === 'Paused' ? 'Resume' : 'Pause') :
    current?.phase === 'Queued' ? 'Download next' : 'Manage in Steam';
  const gameOf = (t: Transfer) => games.find(g => g.id === t.game);
  const art = current && artOf(current, gameOf(current));
  const backdrop = art?.hero || art?.cover;
  const color = useCoverColor(art?.cover, '#8b93a3');

  useEffect(() => {
    list.current?.children[index - start]?.scrollIntoView({ block: 'nearest' });
    setConfirm(false);
    if (current) select(current.id);
  }, [index, count, current?.id, start]);

  async function control(cmd: 'toggle' | 'cancel' | 'next' | 'steam') {
    try {
      await api.queue(cmd, current?.id);
      setError('');
      if (cmd === 'next') select('igdb');
      refreshDownloads();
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

  const problem = error || (feed.failed ? 'Unable to refresh downloads. Retrying…' : '');
  return <div className="overlay page downloads" style={{ '--tint': `color-mix(in srgb, ${color} 50%, #eef2f8)` } as React.CSSProperties}>
    <div className="dl-backdrop" aria-hidden>
      {backdrop && <img key={backdrop} className={art?.hero ? '' : 'from-cover'} src={backdrop} alt="" onError={e => { e.currentTarget.hidden = true; }} />}
    </div>
    <h1 className="page-title">Downloads</h1>
    {problem && <p className="dl-problem" role="alert">{problem}</p>}
    {!items ? !problem && <h2 className="dl-checking">Checking downloads…</h2> :
      !current ? <div className="dl-empty"><NavIcon id="downloads" /><h2>Nothing is downloading</h2><p>Steam downloads and the artwork Couchbox gets for your games show up here.</p></div> :
      <div className="dl-body">
        <Details key={current.id} item={current} feed={feed} game={gameOf(current)} />
        <aside onWheel={wheel('up', 'down')}>
          <div className="dl-line dl-queue-head"><span>Queue</span><span>{index + 1} / {count}</span></div>
          <div className="dl-list" ref={list}>
            {items.slice(start, start + 14).map((t, i) => {
              const pct = percent(t);
              return <div className={'dl-row' + (i + start === index ? ' selected' : '')} key={t.id} data-click="" onClick={() => { sound.move(); select(t.id); }}>
                <FillCover src={artOf(t, gameOf(t)).cover} name={t.name} fill={fillOf(t)} moving={t.phase === 'Downloading'} />
                <div>
                  <span>{t.name}</span>
                  <small>{isArtwork(t) ? 'Artwork' : 'Steam'} · {t.phase === 'Game info' ? 'Getting game info' : t.phase}</small>
                </div>
                {pct !== null && <b>{t.id === 'igdb' ? `${t.done}/${t.total}` : pct + '%'}</b>}
              </div>;
            })}
          </div>
        </aside>
      </div>}
    {confirm && <div className="overlay modal-wrap" {...closeOutside}><div className="modal"><h2>Cancel artwork queue?</h2>
      <div className="hints inline"><Hint btn="a" label="Cancel queue" /><Hint btn="b" label="Keep downloading" /></div></div></div>}
    <footer className="hints">
      {current?.phase === 'Downloading' && <span className="dl-estimate">Speeds and time left are estimates</span>}
      {current && <Hint btn="a" label={action} />}
      {current?.id === 'igdb' && <Hint btn="x" label="Cancel queue" />}
      <Hint btn="b" label="Back" />
    </footer>
  </div>;
}
