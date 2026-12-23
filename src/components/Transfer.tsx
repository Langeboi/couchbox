import { useState } from 'react';
import type { clickable } from '../lib/mouse';
import type { Game, Transfer } from '../lib/types';
import { type Downloads, formatBytes, formatLeft, mainDownload, percent, progress, speed } from '../lib/downloads';

export const artOf = (t: Transfer, game?: Game) => ({
  cover: game?.cover || t.cover, hero: game?.hero || t.hero, logo: game?.logo || t.logo,
});
export const isArtwork = (t: Transfer) => t.id === 'igdb' || t.id.startsWith('art-');

/** Box art that gets its colors back from the bottom up as the download fills. */
export function FillCover({ src, name, fill, moving }: { src: string | null; name: string; fill: number | null; moving?: boolean }) {
  const [broken, setBroken] = useState<string>();
  const layer = src && src !== broken
    ? <img src={src} alt="" draggable={false} onError={() => setBroken(src)} />
    : <span className="fill-name" data-letter={name.trim()[0]?.toUpperCase()}>{name}</span>;
  if (fill === null) return <div className="fill-cover">{layer}</div>;
  return <div className={'fill-cover filling' + (moving ? ' is-moving' : '')}>
    {layer}
    <div className="fill-level" style={{ clipPath: `inset(${100 - fill}% 0 0)` }}>{layer}</div>
    <i style={{ bottom: fill + '%' }} />
  </div>;
}

/** Steam fills its cover. The artwork queue counts games, which says nothing about one cover. */
export const fillOf = (t: Transfer) => isArtwork(t) ? null : progress(t);

/** The current download on Home. Opens the Downloads screen. */
export function DownloadWidget({ downloads, games, focused, mouse }: { downloads: Downloads; games: Game[]; focused: boolean; mouse: ReturnType<typeof clickable> }) {
  const t = mainDownload(downloads.items);
  if (!t) return null;
  const pct = percent(t);
  const rate = t.phase === 'Downloading' ? speed(downloads, t) : null;
  const more = downloads.items!.length - 1;
  const status = isArtwork(t)
    ? (t.phase === 'Paused' ? 'Artwork paused' : 'Getting artwork') + (t.total ? ` · ${t.done} of ${t.total}` : '')
    : rate ? `${formatBytes(rate.average)}/s · ${formatLeft(rate.seconds)} left` : t.phase;
  return <aside {...mouse} className={'dl-widget' + (focused ? ' focused' : '')} aria-label={`Downloads: ${t.name}, ${status}`}>
    <FillCover src={artOf(t, games.find(g => g.id === t.game)).cover} name={t.name} fill={fillOf(t)} moving={t.phase === 'Downloading'} />
    <div>
      <div className="dl-line"><strong>{t.name}</strong>{pct !== null && <b>{pct}%</b>}</div>
      <div className="dl-bar"><i className={t.phase === 'Paused' ? 'paused' : ''} style={{ width: (progress(t) ?? 0) + '%' }} /></div>
      <div className="dl-line"><small>{status}</small>{more > 0 && <small>+{more} more</small>}</div>
    </div>
  </aside>;
}
