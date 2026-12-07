import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppState, Game } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { sound } from '../lib/sound';
import { Clock, Cover, Hint, NavIcon, PadStatus, Stars } from '../components/common';
import { formatAgo, formatPlaytime } from '../lib/format';

type Zone = 'tabs' | 'row' | 'actions';
interface Tab { id: string; label: string; kind: 'filter' | 'system' | 'nav' }

interface Props {
  state: AppState;
  active: boolean;
  onOpen(g: Game): void;
  onLaunch(g: Game): void;
  onToggleFavorite(g: Game): void;
  onNav(screen: 'controllers' | 'settings' | 'power'): void;
}

export function Home({ state, active, onOpen, onLaunch, onToggleFavorite, onNav }: Props) {
  const sysById = useMemo(() => Object.fromEntries(state.systems.map((s) => [s.id, s])), [state.systems]);

  const tabs: Tab[] = useMemo(() => {
    const present = new Set(state.games.map((g) => g.system));
    return [
      { id: 'recent', label: 'Home', kind: 'filter' },
      { id: 'all', label: 'All games', kind: 'filter' },
      { id: 'favorites', label: 'Favorites', kind: 'filter' },
      ...state.systems.filter((s) => present.has(s.id)).map((s) => ({ id: s.id, label: s.name, kind: 'system' as const })),
    ];
  }, [state.games, state.systems]);
  const navTabs: Tab[] = [
    { id: 'controllers', label: 'Controllers', kind: 'nav' },
    { id: 'settings', label: 'Settings', kind: 'nav' },
    { id: 'power', label: 'Power', kind: 'nav' },
  ];
  const allTabs = [...tabs, ...navTabs];

  const [tabIdx, setTabIdx] = useState(0);
  const [selectedTab, setSelectedTab] = useState('recent');
  const [zone, setZone] = useState<Zone>('row');
  const [idx, setIdx] = useState(0);
  const [actionIdx, setActionIdx] = useState(0);

  const games = useMemo(() => {
    const g = state.games;
    if (selectedTab === 'recent') {
      const played = g.filter((x) => x.playtime.lastPlayed).sort((a, b) => (b.playtime.lastPlayed || 0) - (a.playtime.lastPlayed || 0));
      const rest = g.filter((x) => !x.playtime.lastPlayed);
      return [...played, ...rest].slice(0, 30);
    }
    if (selectedTab === 'all') return g;
    if (selectedTab === 'favorites') return g.filter((x) => x.settings.favorite);
    return g.filter((x) => x.system === selectedTab);
  }, [state.games, selectedTab]);

  const game = games[Math.min(idx, games.length - 1)];
  useEffect(() => { if (idx >= games.length) setIdx(Math.max(0, games.length - 1)); }, [games.length, idx]);

  const actions = game ? [
    { id: 'play', label: state.running?.gameId === game.id ? 'Resume' : 'Play' },
    { id: 'details', label: 'Game info & settings' },
    { id: 'fav', label: game.settings.favorite ? '★ Favorite' : '☆ Add to favorites' },
  ] : [];

  const selectTab = (i: number) => {
    const t = allTabs[i];
    setTabIdx(i);
    if (t.kind !== 'nav') { setSelectedTab(t.id); setIdx(0); }
  };

  useLayer((a) => {
    if (a === 'prevTab' || a === 'nextTab') {
      const cur = tabs.findIndex((t) => t.id === selectedTab);
      const n = Math.max(0, Math.min(tabs.length - 1, cur + (a === 'nextTab' ? 1 : -1)));
      if (n !== cur) { sound.move(); selectTab(n); }
      return;
    }
    if (a === 'menu') { sound.confirm(); onNav('power'); return; }
    if (zone === 'tabs') {
      if (a === 'left' || a === 'right') {
        const n = Math.max(0, Math.min(allTabs.length - 1, tabIdx + (a === 'right' ? 1 : -1)));
        if (n !== tabIdx) { sound.move(); setTabIdx(n); if (allTabs[n].kind !== 'nav') { setSelectedTab(allTabs[n].id); setIdx(0); } }
      } else if (a === 'down') { if (games.length) { sound.move(); setZone('row'); } }
      else if (a === 'confirm') {
        const t = allTabs[tabIdx];
        sound.confirm();
        if (t.kind === 'nav') onNav(t.id as 'controllers' | 'settings' | 'power');
        else setZone('row');
      }
      return;
    }
    if (zone === 'row') {
      if (a === 'left' && idx > 0) { sound.move(); setIdx(idx - 1); }
      else if (a === 'right' && idx < games.length - 1) { sound.move(); setIdx(idx + 1); }
      else if (a === 'up') { sound.move(); setZone('tabs'); setTabIdx(tabs.findIndex((t) => t.id === selectedTab)); }
      else if (a === 'down' && game) { sound.move(); setZone('actions'); setActionIdx(0); }
      else if (a === 'confirm' && game) { sound.launch(); onLaunch(game); }
      else if (a === 'options' && game) { sound.confirm(); onOpen(game); }
      return;
    }
    if (zone === 'actions') {
      if (a === 'left' && actionIdx > 0) { sound.move(); setActionIdx(actionIdx - 1); }
      else if (a === 'right' && actionIdx < actions.length - 1) { sound.move(); setActionIdx(actionIdx + 1); }
      else if (a === 'up' || a === 'back') { sound.move(); setZone('row'); }
      else if (a === 'confirm' && game) {
        const act = actions[actionIdx].id;
        if (act === 'play') { sound.launch(); onLaunch(game); }
        else if (act === 'details') { sound.confirm(); onOpen(game); }
        else { sound.confirm(); onToggleFavorite(game); }
      }
    }
  }, active);

  // Keep the selected tile in view.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rowRef.current?.children[idx] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  }, [idx, selectedTab]);

  const sys = game ? sysById[game.system] : undefined;
  const meta = game?.meta;

  return (
    <div className="home">
      <div className="hero" key={game?.id || 'none'}>
        {game?.hero ? <img src={game.hero} alt="" /> : <div className="hero-gen" style={{ background: `radial-gradient(ellipse at 70% 20%, ${sys?.color || '#333'}55 0%, transparent 60%)` }} />}
        <div className="hero-fade" />
      </div>

      <header className="topbar">
        <nav className="tabs">
          {tabs.map((t, i) => (
            <span key={t.id} className={`tab ${selectedTab === t.id ? 'selected' : ''} ${zone === 'tabs' && tabIdx === i ? 'focused' : ''}`}>{t.label}</span>
          ))}
        </nav>
        <div className="status">
          {navTabs.map((t, j) => {
            const i = tabs.length + j;
            return (
              <span key={t.id} className={`icon-btn ${zone === 'tabs' && tabIdx === i ? 'focused' : ''}`} title={t.label}>
                <NavIcon id={t.id} />
              </span>
            );
          })}
          <PadStatus xpads={state.pads} />
          <Clock />
        </div>
      </header>

      {games.length === 0 ? (
        <div className="empty">
          <h2>{selectedTab === 'favorites' ? 'No favorites yet' : 'No games found'}</h2>
          <p className="muted">
            {selectedTab === 'favorites'
              ? 'Open a game and add it to your favorites.'
              : <>Put games in <code>{state.config.romRoot}\&lt;system&gt;</code> (for example <code>ps2</code>, <code>gc</code>, <code>snes</code>), then rescan from Settings.</>}
          </p>
        </div>
      ) : (
        <>
          <div className={`row ${zone === 'row' ? 'row-active' : ''}`} ref={rowRef}>
            {games.map((g, i) => (
              <div key={g.id} className={`tile ${i === idx ? 'selected' : ''} ${zone === 'row' && i === idx ? 'focused' : ''}`}>
                <Cover game={g} system={sysById[g.system]} />
                {state.running?.gameId === g.id && <span className="badge-running">Running</span>}
              </div>
            ))}
          </div>

          {game && (
            <section className="info">
              <h1 className="title">{game.title}</h1>
              <div className="meta-line">
                <span className="pill" style={{ borderColor: sys?.color }}>{sys?.name}</span>
                {meta?.year && <span>{meta.year}</span>}
                {meta?.genres?.length ? <span>{meta.genres.slice(0, 2).join(' · ')}</span> : null}
                <Stars rating={meta?.rating} />
              </div>
              <p className="desc">{meta?.description || (meta?.found === false ? 'No description found for this game.' : 'Game info not loaded yet. Add IGDB keys in Settings to fetch descriptions, ratings and art.')}</p>
              <div className="actions">
                {actions.map((a, i) => (
                  <span key={a.id} className={`btn ${a.id === 'play' ? 'btn-primary' : ''} ${zone === 'actions' && actionIdx === i ? 'focused' : ''}`}>{a.label}</span>
                ))}
                <span className="playstats">
                  <span>{game.playtime.seconds ? <><b>{formatPlaytime(game.playtime.seconds)}</b> played</> : 'Not played yet'}</span>
                  <span className="muted">Last played {formatAgo(game.playtime.lastPlayed)}</span>
                </span>
              </div>
            </section>
          )}
        </>
      )}

      <footer className="hints">
        <Hint btn="a" label={zone === 'tabs' ? 'Select' : 'Play'} />
        <Hint btn="x" label="Info" />
        <Hint btn="lb" label="" /><Hint btn="rb" label="Switch shelf" />
        <Hint btn="menu" label="Power" />
      </footer>
    </div>
  );
}
