import {openConsole} from '../lib/console';
import { Wave } from '../components/Wave';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppState, Game, Session } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { getDevice } from '../lib/input';
import { clickable, closeOutside, send, wheel } from '../lib/mouse';
import { sound } from '../lib/sound';
import { Clock, Cover, Hint, NavIcon, PadStatus, Stars } from '../components/common';
import { Keyboard } from '../components/Keyboard';
import { Avatar } from '../components/Avatar';
import { DownloadWidget } from '../components/Transfer';
import { useCoverColor } from '../lib/color';
import { useDownloads } from '../lib/downloads';
import { formatAgo, formatElapsed, formatPlaytime } from '../lib/format';
import { letterOf, searchGames, SORTS, sortGames, type SortKey } from '../lib/library';

type Zone = 'tabs' | 'shelf' | 'actions' | 'downloads';
type View = 'spotlight' | 'carousel' | 'grid';
interface Tab { id: string; label: string; kind: 'filter' | 'system' | 'nav'; count?: number }

interface Props {
  state: AppState;
  active: boolean;
  onOpen(g: Game): void;
  onLaunch(g: Game): void;
  onCloseGame(g: Game): void;
  onToggleFavorite(g: Game): void;
  onNav(screen: 'guide' | 'downloads' | 'controllers' | 'settings' | 'power' | 'profiles'): void;
}

const GRID_COLS = 7;
const pref = <T,>(k: string, d: T): T => { try { return (JSON.parse(localStorage.getItem('cb.' + k) || 'null') as T) ?? d; } catch { return d; } };
const savePref = (k: string, v: unknown) => localStorage.setItem('cb.' + k, JSON.stringify(v));

export function Home({ state, active, onOpen, onLaunch, onCloseGame, onToggleFavorite, onNav }: Props) {
  const sysById = useMemo(() => Object.fromEntries(state.systems.map((s) => [s.id, s])), [state.systems]);
  const sessionById = useMemo(() => new Map<string, Session>(state.sessions.map((s) => [s.gameId, s])), [state.sessions]);

  const [view, setView] = useState<View>(() => pref('view', 'spotlight'));
  const [sort, setSort] = useState<SortKey>(() => pref('sort', 'name'));
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => savePref('view', view), [view]);
  useEffect(() => savePref('sort', sort), [sort]);

  const tabs: Tab[] = useMemo(() => {
    const present = new Set(state.games.map((g) => g.system));
    const t: Tab[] = [];
    t.push({ id: 'recent', label: 'Games', kind: 'filter' }, { id: 'all', label: 'Library', kind: 'filter' }, { id: 'favorites', label: 'Favorites', kind: 'filter' });
    if (state.sessions.length) t.push({ id: 'resume', label: 'Quick Resume', kind: 'filter' });
    for (const s of state.systems) if (present.has(s.id)) t.push({ id: s.id, label: s.name, kind: 'system' });
    return t;
  }, [state.games, state.systems, state.sessions.length]);
  const navTabs: Tab[] = [
    { id: 'search', label: 'Search', kind: 'nav' },
    { id: 'downloads', label: 'Downloads', kind: 'nav' },
    { id: 'controllers', label: 'Controllers', kind: 'nav' },
    { id: 'settings', label: 'Settings', kind: 'nav' },
    { id: 'power', label: 'Power', kind: 'nav' },
    { id: 'profiles', label: 'Profiles', kind: 'nav' },
  ];

  const [shelf, setShelf] = useState('recent');
  const [platformsOpen, setPlatformsOpen] = useState(false);
  const platforms = tabs.filter(t => t.kind === 'system');
  const platform = platforms.find(t => t.id === shelf);
  const sections = tabs.filter(t => t.kind === 'filter');
  if (platforms.length) sections.push({ id: 'systems', label: platform?.label || 'Platforms', kind: 'system' });
  const allTabs = [...sections, ...navTabs];
  const [tabId, setTabId] = useState('recent');
  const selectedTab = platform ? 'systems' : shelf;
  const tabIdx = Math.max(0, allTabs.findIndex(t => t.id === tabId));
  const [zone, setZone] = useState<Zone>('shelf');
  const [idx, setIdx] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [actionIdx, setActionIdx] = useState(0);
  const downloads = useDownloads();
  const downloading = !!downloads.items?.length;
  // The widget leaves with the last download. Don't leave the focus behind.
  useEffect(() => { if (zone === 'downloads' && !downloading) setZone('actions'); }, [zone, downloading]);
  useEffect(() => { if (!tabs.some((t) => t.id === shelf)) setShelf('recent'); }, [tabs, shelf]);

  const games = useMemo(() => {
    let g = state.games;
    if (query) g = searchGames(g, query, state.systems);
    else if (shelf === 'resume') {
      return [...state.sessions].sort((a, b) => (a.state === 'running' ? -1 : b.state === 'running' ? 1 : (b.suspendedAt || 0) - (a.suspendedAt || 0)))
        .map((s) => state.games.find((x) => x.id === s.gameId)).filter(Boolean) as Game[];
    } else if (shelf === 'recent') {
      // Home: what you played lately, then everything else by name.
      const played = sortGames(g.filter((x) => x.playtime.lastPlayed), 'recent', state.systems);
      return [...played, ...sortGames(g.filter((x) => !x.playtime.lastPlayed), 'name', state.systems)].slice(0, 40);
    } else if (shelf === 'favorites') g = g.filter((x) => x.settings.favorite);
    else if (shelf !== 'all') g = g.filter((x) => x.system === shelf);
    return sortGames(g, sort, state.systems);
  }, [state.games, state.sessions, state.systems, shelf, sort, query]);

  // A metadata refresh or playtime update can reorder the shelf mid-session.
  const selectedIndex = selectedId ? games.findIndex(g => g.id === selectedId) : -1;
  const clampIdx = selectedIndex >= 0 ? selectedIndex : Math.max(0, Math.min(idx, games.length - 1));
  const game = games[clampIdx];
  useEffect(() => {
    setSelectedId(game?.id);
    setIdx(clampIdx);
  }, [clampIdx, game?.id]);
  const moveTo = (i: number) => { setSelectedId(undefined); setIdx(i); };

  const session = game ? sessionById.get(game.id) : undefined;
  const cinematic = view === 'spotlight';
  const actions = game ? [
    { id: 'play', label: session ? (session.state === 'closing' ? 'Closing…' : 'Resume') : 'Play' },
    { id: 'details', label: 'Info & settings' },
    { id: 'fav', label: game.settings.favorite ? '★ Favorite' : '☆ Favorite' },
    ...(session ? [{ id: 'close', label: 'Close game' }] : []),
  ] : [];

  // Pointing at another game would move the whole shelf, so games wait for a click.
  // A second click plays: the first may have moved another game under the pointer.
  const pick = (i: number, clicks: number) => {
    if (i === clampIdx || clicks > 1) send('confirm', () => setZone('shelf'));
    else { sound.move(); moveTo(i); setZone('shelf'); }
  };
  // Without this the prompts for the games, like Sort & view, are out of the mouse's reach.
  const leave = { onMouseLeave: () => { if (getDevice() === 'keyboard') setZone('shelf'); } };
  const tabProps = (id: string) => clickable(() => { setZone('tabs'); setTabId(id); });

  const switchShelf = (id: string) => { setShelf(id); moveTo(0); setQuery(''); };

  const startSearch = useCallback(() => { sound.confirm(); setSearching(true); setZone('shelf'); moveTo(0); }, []);

  const jump = (dir: 1 | -1) => {
    if (!games.length) return;
    if (sort === 'name' && shelf !== 'recent' && shelf !== 'resume') {
      // A to Z: jump to the next / previous starting letter.
      const cur = letterOf(games[clampIdx]);
      let i = clampIdx;
      if (dir > 0) { while (i < games.length - 1 && letterOf(games[i]) === cur) i++; }
      else {
        while (i > 0 && letterOf(games[i - 1]) === cur) i--;
        if (i > 0) { i--; const l = letterOf(games[i]); while (i > 0 && letterOf(games[i - 1]) === l) i--; }
      }
      moveTo(i);
    } else {
      const step = view === 'grid' ? GRID_COLS * 3 : 8;
      moveTo(Math.max(0, Math.min(games.length - 1, clampIdx + dir * step)));
    }
    sound.move();
  };

  useLayer((a) => {
    if (a === 'search') return startSearch();
    if (a === 'library') { sound.confirm(); setMenuOpen(true); return; }
    if(a==='sessions'){openConsole();return;}
    if (a === 'menu') { sound.confirm(); onNav('guide'); return; }
    if (a === 'prevTab' || a === 'nextTab') {
      const cur = tabs.findIndex((t) => t.id === shelf);
      const n = Math.max(0, Math.min(tabs.length - 1, cur + (a === 'nextTab' ? 1 : -1)));
      if (n !== cur || query) {
        sound.move(); switchShelf(tabs[n].id);
        setTabId(tabs[n].kind === 'system' ? 'systems' : tabs[n].id);
        setZone('shelf');
      }
      return;
    }
    if (a === 'pageUp' || a === 'pageDown') return jump(a === 'pageDown' ? 1 : -1);
    if (a === 'back' && query) { sound.back(); setQuery(''); moveTo(0); return; }

    if (zone === 'tabs') {
      if (a === 'left' || a === 'right') {
        const n = Math.max(0, Math.min(allTabs.length - 1, tabIdx + (a === 'right' ? 1 : -1)));
        if (n !== tabIdx) { sound.move(); setTabId(allTabs[n].id); }
      } else if (a === 'down' || a === 'back') { if (games.length) { sound.move(); setZone('shelf'); } }
      else if (a === 'confirm') {
        const t = allTabs[tabIdx];
        if (!t) return;
        if (t.id === 'search') return startSearch();
        sound.confirm();
        if (t.kind === 'nav') onNav(t.id as 'guide' | 'downloads' | 'controllers' | 'settings' | 'power' | 'profiles');
        else if (t.kind === 'system') setPlatformsOpen(true);
        else { if (shelf !== t.id || query) switchShelf(t.id); setZone('shelf'); }
      }
      return;
    }
    if (zone === 'shelf') {
      const cols = view === 'grid' ? GRID_COLS : games.length;
      if (a === 'left' && clampIdx > 0) { sound.move(); moveTo(clampIdx - 1); }
      else if (a === 'right' && clampIdx < games.length - 1) { sound.move(); moveTo(clampIdx + 1); }
      else if (a === 'up') {
        if (view === 'grid' && clampIdx >= cols) { sound.move(); moveTo(clampIdx - cols); }
        else { sound.move(); setZone('tabs'); setTabId(selectedTab); }
      } else if (a === 'down') {
        if (view === 'grid' && clampIdx + cols < games.length) { sound.move(); moveTo(clampIdx + cols); }
        else if (view === 'grid' && Math.floor(clampIdx / cols) < Math.floor((games.length - 1) / cols)) { sound.move(); moveTo(games.length - 1); }
        else if (game) { sound.move(); setZone('actions'); setActionIdx(0); }
      }
      else if (a === 'confirm' && game) { sound.launch(); onLaunch(game); }
      else if (a === 'options' && game) { sound.confirm(); onOpen(game); }
      return;
    }
    if (zone === 'actions') {
      if (a === 'left' && actionIdx > 0) { sound.move(); setActionIdx(actionIdx - 1); }
      else if (a === 'right' && actionIdx < actions.length - 1) { sound.move(); setActionIdx(actionIdx + 1); }
      else if (a === 'right' && downloading) { sound.move(); setZone('downloads'); }
      else if (a === 'up' || a === 'back') { sound.move(); setZone('shelf'); }
      else if (a === 'confirm' && game) {
        const act = actions[Math.min(actionIdx, actions.length - 1)].id;
        if (act === 'play') { sound.launch(); onLaunch(game); }
        else if (act === 'close') { sound.back(); onCloseGame(game); setActionIdx(0); }
        else if (act === 'details') { sound.confirm(); onOpen(game); }
        else { sound.confirm(); onToggleFavorite(game); }
      }
      return;
    }
    if (zone === 'downloads') {
      if (a === 'left') { sound.move(); setZone('actions'); setActionIdx(Math.max(0, actions.length - 1)); }
      else if (a === 'up' || a === 'back') { sound.move(); setZone('shelf'); }
      else if (a === 'confirm') { sound.confirm(); onNav('downloads'); }
    }
  }, active && !searching && !menuOpen && !platformsOpen);

  // Typing on a physical keyboard starts a search.
  useEffect(() => {
    if (!active || searching || menuOpen || platformsOpen) return;
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1 || !/[a-z0-9]/i.test(e.key) || 'moqey'.includes(e.key)) return;
      e.preventDefault();
      setSearching(true); setQuery(e.key.toLowerCase()); moveTo(0); setZone('shelf');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [active, searching, menuOpen, platformsOpen]);

  const sys = game ? sysById[game.system] : undefined;
  const meta = game?.meta;
  const profile = state.profiles.find((p) => p.id === state.activeProfile);
  const shelfLabel = query ? `Results for “${query}”` : tabs.find((t) => t.id === shelf)?.label;
  const sortLabel = shelf === 'recent' ? 'Recently played first' : shelf === 'resume' ? 'Suspended games' : SORTS.find((s) => s.id === sort)?.label;

  return (
    <div className={`home view-${view} ${searching ? 'searching' : ''}`}>
      <Backdrop game={game} color={sys?.color} />

      <header className="topbar" {...leave}>
        <nav className="tabs">
          {sections.map((t, i) => (
            <span key={t.id} {...tabProps(t.id)} className={`tab ${selectedTab === t.id && !query ? 'selected' : ''} ${zone === 'tabs' && tabIdx === i ? 'focused' : ''}`}>
              {t.label}{t.kind === 'system' && <svg viewBox="0 0 16 10"><path d="M1 1l7 7 7-7" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>}
            </span>
          ))}
        </nav>
        <div className="status">
          {navTabs.map((t, j) => t.id === 'profiles' ? (
            <span key={t.id} {...tabProps(t.id)} title={profile?.name} className={`profile-chip ${zone === 'tabs' && tabIdx === sections.length + j ? 'focused' : ''}`}>
              <Avatar profile={profile} size={2.55} />
            </span>
          ) : (
            <span key={t.id} {...tabProps(t.id)} className={`icon-btn ${zone === 'tabs' && tabIdx === sections.length + j ? 'focused' : ''}`} title={t.label}><NavIcon id={t.id} /></span>
          ))}

          <Clock />
        </div>
      </header>

      {cinematic && game ? <div className="tile-name" key={"label-" + game.id}>
        <span className="platform-tag">{sys?.name}</span>
        <span>{game.title}</span>
        {query && <small>“{query}” · {games.length} results</small>}
      </div> : <div className="subbar">
        <span className="subbar-title">{shelfLabel}</span>
        <span className="muted">{games.length} {games.length === 1 ? 'game' : 'games'}</span>
        {!query && <span className="muted">· {sortLabel}</span>}
        {game && sort === 'name' && shelf !== 'recent' && shelf !== 'resume' && <span className="letter-chip">{letterOf(game)}</span>}
      </div>}

      {games.length === 0 ? (
        <div className="empty">
          <h2>{query ? 'No matches' : shelf === 'favorites' ? 'No favorites yet' : 'No games found'}</h2>
          <p className="muted">
            {query ? 'Try fewer letters, or search by system or genre.'
              : shelf === 'favorites' ? 'Open a game and add it to your favorites.'
              : <>Put games in <code>{state.config.romRoot}\&lt;system&gt;</code> (for example <code>ps2</code>, <code>gc</code>, <code>snes</code>), then rescan from Settings.</>}
          </p>
        </div>
      ) : view === 'spotlight' ? (
        <Spotlight games={games} idx={clampIdx} focused={zone === 'shelf'} onPick={pick} onWheel={wheel('left', 'right', () => setZone('shelf'))} sysById={sysById} sessions={sessionById} />
      ) : view === 'carousel' ? (
        <Carousel games={games} idx={clampIdx} focused={zone === 'shelf'} onPick={pick} onWheel={wheel('left', 'right', () => setZone('shelf'))} sysById={sysById} sessions={sessionById} />
      ) : (
        <Grid games={games} idx={clampIdx} focused={zone === 'shelf'} onPick={pick} sysById={sysById} sessions={sessionById} />
      )}

      {game && (
        <section className="info" key={game.id}>
          <GameTitle game={game} />
          {!cinematic && <>
          <div className="meta-line">
            <span className="pill" style={{ borderColor: sys?.color }}>{sys?.name}</span>
            {meta?.year && <span>{meta.year}</span>}
            {meta?.genres?.length ? <span>{meta.genres.slice(0, 2).join(' · ')}</span> : null}
            <Stars rating={meta?.rating} />
            <span className="muted">{game.playtime.seconds ? `${formatPlaytime(game.playtime.seconds)} played · ${formatAgo(game.playtime.lastPlayed)}` : 'Not played yet'}</span>
          </div>
          {session && <SessionLine s={session} />}
          <p className="desc">{meta?.description || (meta?.found === false ? 'No description found for this game.' : 'Game info is available through IGDB in Settings.')}</p>
          </>}
          {cinematic && meta?.description && <p className="desc">{meta.description}</p>}
          <div className="actions" {...leave}>
            {actions.map((a, i) => {
              const focus = zone === 'actions' && Math.min(actionIdx, actions.length - 1) === i;
              return <span key={a.id} {...clickable(() => { setZone('actions'); setActionIdx(i); })} aria-label={a.label} data-label={a.label} className={`btn ${a.id === 'play' ? 'btn-primary' : ''} ${a.id === 'close' ? 'btn-danger' : ''} ${focus ? 'focused' : ''}`}>
                {cinematic && a.id !== 'play' ? <ActionIcon id={a.id} favorite={game.settings.favorite} /> : a.label}
              </span>;
            })}
          </div>
        </section>
      )}

      {cinematic && game && <aside className="play-record">
        {session && <div><small>Quick Resume</small><span>{session.state === 'suspended' ? 'Suspended' : session.state === 'closing' ? 'Closing' : 'Playing'}</span></div>}
        {game.playtime.seconds > 0 && <div><small>Time played</small><span>{formatPlaytime(game.playtime.seconds)}</span></div>}
      </aside>}

      <DownloadWidget downloads={downloads} games={state.games} focused={zone === 'downloads'} mouse={{ ...clickable(() => setZone('downloads')), ...leave }} />

      <footer className="hints">
        <div className="connection">
          <PadStatus xpads={state.pads} />
          <NetworkStatus />
          {state.config.nas.enabled && <NasIndicator state={state.nas.state} />}
        </div>
        {zone === 'tabs' ? <><Hint btn="a" label="Select" /><Hint btn="b" label="Back" /></>
          : zone === 'actions' ? <><Hint btn="a" label={actions[Math.min(actionIdx, actions.length - 1)]?.label || 'Select'} /><Hint btn="b" label="Back" /></>
          : zone === 'downloads' ? <><Hint btn="a" label="Open downloads" /><Hint btn="b" label="Back" /></>
          : <><Hint btn="x" label="Game info" /><Hint btn="y" label="Sort & view" /><Hint btn="menu" label="Guide" /></>}
      </footer>

      {platformsOpen && <PlatformList platforms={platforms} current={shelf} onClose={() => setPlatformsOpen(false)}
        onChoose={id => { switchShelf(id); setPlatformsOpen(false); setZone('shelf'); }} />}
      {searching && (
        <Keyboard value={query} resultCount={games.length} onChange={(v) => { setQuery(v); moveTo(0); }} onClose={() => { setSearching(false); setZone('shelf'); }} />
      )}
      {menuOpen && (
        <LibraryMenu
          view={view} sort={sort}
          onView={setView} onSort={(s) => { setSort(s); moveTo(0); }}
          onSearch={() => { setMenuOpen(false); startSearch(); }}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </div>
  );
}

function ActionIcon({ id, favorite }: { id: string; favorite?: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden>
    {id === 'details' ? [4, 12, 20].map(x => <circle key={x} cx={x} cy="12" r="2" fill="currentColor" />)
      : id === 'fav' ? <path d="M12 21 3.5 12C-2 5 7 0 12 6c5-6 14-1 8.5 6Z" fill={favorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" />
      : <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>}
  </svg>;
}

function PlatformList({ platforms, current, onChoose, onClose }: {
  platforms: Tab[]; current: string; onChoose(id: string): void; onClose(): void;
}) {
  const [i, move] = useState(Math.max(0, platforms.findIndex(t => t.id === current)));
  const selected = useRef<HTMLDivElement>(null);
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [i]);
  useLayer(a => {
    if (a === 'back') { sound.back(); onClose(); }
    else if (a === 'confirm' && platforms[i]) { sound.confirm(); onChoose(platforms[i].id); }
    else if (a === 'up' || a === 'down') {
      sound.move(); move(Math.max(0, Math.min(platforms.length - 1, i + (a === 'up' ? -1 : 1))));
    }
  });
  return <div className="side-panel-wrap" {...closeOutside}><aside className="side-panel platforms">
    <h2>Platforms</h2>
    <div>{platforms.map((t, n) => <div key={t.id} {...clickable(() => move(n))} ref={i === n ? selected : undefined}
      className={'menu-item' + (i === n ? ' focused' : '')}>{t.label}{t.id === current && ' ✓'}</div>)}</div>
    <footer className="hints inline"><Hint btn="a" label="Select" /><Hint btn="b" label="Back" /></footer>
  </aside></div>;
}

function NetworkStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return <span className={online ? 'net-online' : 'net-offline'} title={online ? 'Online' : 'Offline'}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="12" cy="12" r="10" /><ellipse cx="12" cy="12" rx="4.6" ry="10" /><path d="M2 12h20M4 6.5q8 3 16 0M4 17.5q8-3 16 0" />
    </svg>{!online && 'Offline'}</span>;
}

function NasIndicator({ state }: { state: string }) {
  const label = state === 'ok' ? 'Saves synced to NAS' : state === 'syncing' ? 'Syncing saves…' : state === 'offline' ? 'NAS not reachable' : 'NAS sync off';
  return (
    <span className={`nas-ind nas-${state}`} title={label}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="4" width="18" height="7" rx="1.5" /><rect x="3" y="13" width="18" height="7" rx="1.5" /><path d="M7 7.5h.01M7 16.5h.01" /></svg>
    </span>
  );
}

function SessionLine({ s }: { s: Session }) {
  return (
    <div className={`session-line state-${s.state}`}>
      <span className="session-dot" />
      {s.state === 'running' ? 'Playing now' : s.state === 'closing' ? 'Saving and closing…' : `Suspended ${formatAgo(s.suspendedAt).toLowerCase()}`}
      <span className="muted">· {formatElapsed(s.playedMs)} this session</span>
    </div>
  );
}

function GameTitle({ game }: { game: Game }) {
  const [failed, setFailed] = useState(false);
  return game.logo && !failed
    ? <img className="game-logo" src={game.logo} alt={game.title} onError={() => setFailed(true)} />
    : <h1 className="title">{game.title}</h1>;
}

// Decode before swapping so a slow local drive cannot flash an empty frame.
// Keep the previous frame behind the entrance animation.
function Backdrop({ game, color }: { game?: Game; color?: string }) {
  const tint = useCoverColor(game?.cover, color || '#3a3d44');
  const [frames, setFrames] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    const url = game?.hero || '';
    const swap = (src: string) => {
      if (!cancelled) setFrames(old => old.at(-1) === src ? old : [...old.slice(-1), src]);
    };
    if (url) {
      const image = new Image();
      image.src = url;
      image.decode().then(() => swap(url), () => swap(''));
    } else swap('');
    return () => { cancelled = true; };
  }, [game?.hero]);
  return (
    <div className="hero">
      {frames.map(src => src ? <img className="scene" key={src} src={src} alt="" /> : <div key="sky" className="scene"><Wave /></div>)}
      <div className="hero-tint" style={{ background: 'linear-gradient(112deg, ' + tint + ', transparent 75%)' }} />
    </div>
  );
}

interface ShelfProps { games: Game[]; idx: number; focused: boolean; onPick(i: number, clicks: number): void; onWheel?(e: React.WheelEvent): void; sysById: Record<string, AppState['systems'][number]>; sessions: Map<string, Session> }

function StatusBadge({ s }: { s?: Session }) {
  if (!s) return null;
  return <span className={`badge badge-${s.state}`}>{s.state === 'running' ? '▶ Playing' : s.state === 'closing' ? 'Closing' : '❚❚ Suspended'}</span>;
}

function Spotlight({ games, idx, focused, onPick, onWheel, sysById, sessions }: ShelfProps) {
  const start = Math.max(0, idx - 1);
  return <div className={'filmstrip' + (focused ? ' is-focused' : '')} onWheel={onWheel}>
    {games.slice(start, idx + 15).map((g, j) => {
      const offset = start + j - idx;
      const x = offset < 0 ? -9.35 : offset > 0 ? 13.45 + (offset - 1) * 9.35 : 0;
      return <div className={'poster' + (!offset ? ' current' : '')} key={g.id} data-click="" onClick={e => onPick(start + j, e.detail)}
        style={{ transform: 'translateX(' + x + 'rem) scale(' + (!offset ? 1.5 : 1) + ')' }}>
        <Cover game={g} system={sysById[g.system]} />
        <StatusBadge s={sessions.get(g.id)} />
      </div>;
    })}
  </div>;
}

/** Box art front and centre: the selected cover is big, its neighbours fan out in 3D. */
function Carousel({ games, idx, focused, onPick, onWheel, sysById, sessions }: ShelfProps) {
  const span = 6;
  const from = Math.max(0, idx - span);
  const to = Math.min(games.length, idx + span + 1);
  return (
    <div className={`carousel ${focused ? 'is-focused' : ''}`} onWheel={onWheel}>
      {games.slice(from, to).map((g, j) => {
        const i = from + j;
        const d = i - idx;
        const ad = Math.abs(d);
        const sign = Math.sign(d);
        const x = d === 0 ? 0 : sign * (15.5 + (ad - 1) * 7);
        const style = {
          transform: `translateX(${x}rem) translateZ(${d === 0 ? 0 : -9 - ad * 0.5}rem) rotateY(${d === 0 ? 0 : -sign * 42}deg)`,
          zIndex: 100 - ad,
          opacity: ad > 5 ? 0 : 1 - Math.max(0, ad - 3) * 0.3,
        };
        return (
          <div key={g.id} data-click="" onClick={(e) => onPick(i, e.detail)} className={`cf-item ${d === 0 ? 'center' : ''}`} style={style}>
            <Cover game={g} system={sysById[g.system]} size="lg" />
            <StatusBadge s={sessions.get(g.id)} />
          </div>
        );
      })}
    </div>
  );
}

function Grid({ games, idx, focused, onPick, sysById, sessions }: ShelfProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.children[idx] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [idx]);
  return (
    <div className="grid-wrap">
      <div className="grid" ref={ref} style={{ gridTemplateColumns: `repeat(${GRID_COLS}, 1fr)` }}>
        {games.map((g, i) => (
          <div key={g.id} data-click="" onClick={(e) => onPick(i, e.detail)} className={`grid-item ${i === idx ? 'selected' : ''} ${focused && i === idx ? 'focused' : ''}`}>
            <Cover game={g} system={sysById[g.system]} />
            <StatusBadge s={sessions.get(g.id)} />
          </div>
        ))}
      </div>
    </div>
  );
}

function LibraryMenu({ view, sort, onView, onSort, onSearch, onClose }: {
  view: View; sort: SortKey; onView(v: View): void; onSort(s: SortKey): void; onSearch(): void; onClose(): void;
}) {
  const rows = [
    { id: 'search', label: 'Search…' },
    { id: 'view-spotlight', label: 'Cinematic' },
    { id: 'view-carousel', label: 'Box art carousel' },
    { id: 'view-grid', label: 'Box art grid' },
    ...SORTS.map((s) => ({ id: 'sort-' + s.id, label: s.label })),
  ];
  const [i, setI] = useState(() => Math.max(0, rows.findIndex((r) => r.id === 'sort-' + sort)));
  useLayer((a) => {
    if (a === 'back' || a === 'library') { sound.back(); onClose(); }
    else if (a === 'up' && i > 0) { sound.move(); setI(i - 1); }
    else if (a === 'down' && i < rows.length - 1) { sound.move(); setI(i + 1); }
    else if (a === 'confirm') {
      sound.confirm();
      const id = rows[i].id;
      if (id === 'search') onSearch();
      else if (id.startsWith('view-')) onView(id.slice(5) as View);
      else onSort(id.slice(5) as SortKey);
    }
  });
  return (
    <div className="side-panel-wrap" {...closeOutside}>
      <aside className="side-panel">
        <h2>Library</h2>
        {rows.map((r, n) => {
          const checked = r.id === 'view-' + view || r.id === 'sort-' + sort;
          return (
            <div key={r.id}>
              {r.id === 'view-spotlight' && <h3 className="section">View</h3>}
              {r.id === 'sort-name' && <h3 className="section">Sort by</h3>}
              <div {...clickable(() => setI(n))} className={`menu-item ${n === i ? 'focused' : ''}`}>
                <span>{r.label}</span>{checked && <span className="check">✓</span>}
              </div>
            </div>
          );
        })}
        <div className="hints inline"><Hint btn="a" label="Select" /><Hint btn="b" label="Close" /></div>
      </aside>
    </div>
  );
}
