import { useCallback, useEffect, useState } from 'react';
import type { AppState, Game } from './lib/types';
import { api } from './lib/api';
import { useLayer } from './lib/useLayer';
import { sound } from './lib/sound';
import { Home } from './screens/Home';
import { GameDetail } from './screens/GameDetail';
import { Controllers } from './screens/Controllers';
import { Settings } from './screens/Settings';
import { Profiles } from './screens/Profiles';
import { Cover, Hint } from './components/common';

type Overlay = null | { kind: 'detail'; id: string } | { kind: 'controllers' } | { kind: 'settings' } | { kind: 'power' } | { kind: 'profiles'; startup?: boolean };
interface Toast { id: number; text: string; kind: string }

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  // Loading screen shown above everything while a game starts, resumes or closes.
  const [cover, setCover] = useState<{ phase: string; gameId: string; pc?: boolean } | null>(null);

  const toast = useCallback((text: string, kind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  useEffect(() => {
    api.state().then((s) => {
      setState(s);
      if (s.config.askProfileOnStart && s.profiles.length > 1) setOverlay({ kind: 'profiles', startup: true });
    });
    const offs = [
      api.onState((s) => setState(s)),
      api.onCover((c) => setCover(c.phase === 'ready' || c.phase === 'done' || c.phase === 'peek' ? null : c)),
      api.onNas((nas) => setState((s) => (s ? { ...s, nas } : s))),
      api.onPads((pads) => setState((s) => (s ? { ...s, pads } : s))),
      api.onSessions((sessions) => setState((s) => (s ? { ...s, sessions } : s))),
      api.onHome(() => setOverlay(null)),
      api.onGameEnded((r) => {
        setState((s) => s ? { ...s, games: s.games.map((g) => (g.id === r.gameId ? r.game : g)) } : s);
        if (r.error) toast(`Could not start the game: ${r.error}`, 'error');
        else if (r.seconds < 10) toast(r.game.pc ? `${r.game.title} closed` : 'The game closed right away. Check the emulator path and settings.', r.game.pc ? 'info' : 'error');
        else toast(`${r.game.title} closed · ${Math.max(1, Math.round(r.seconds / 60))} min played`);
      }),
      api.onMetaProgress((p) => setState((s) => s ? { ...s, games: s.games.map((g) => (g.id === p.game.id ? p.game : g)) } : s)),
      api.onToast((t) => toast(t.text, t.kind)),
    ];
    return () => offs.forEach((o) => o());
  }, [toast]);

  const updateGame = (g: Game) => setState((s) => (s ? { ...s, games: s.games.map((x) => (x.id === g.id ? g : x)) } : s));

  const launch = async (g: Game) => {
    const existing = state?.sessions.find((s) => s.gameId === g.id);
    if (existing?.state === 'closing') return;
    setCover({ phase: existing ? 'resuming' : 'starting', gameId: g.id, pc: g.pc });
    const r = await api.launch(g.id);
    if (!r.ok) { setCover(null); toast(r.error || 'Could not start the game', 'error'); }
    else if (!window.couchbox) setTimeout(() => setCover(null), 2500); // browser preview
  };

  const closeGame = (g: Game) => { api.closeGame(g.id); toast(`Closing ${g.title}…`); };

  if (!state) return <div className="boot"><div className="boot-logo">Couchbox</div></div>;

  const detailGame = overlay?.kind === 'detail' ? state.games.find((g) => g.id === overlay.id) : undefined;
  const coverGame = cover ? state.games.find((g) => g.id === cover.gameId) : undefined;
  const coverStore = coverGame?.pc ? state.systems.find((s) => s.id === coverGame.system)?.name : undefined;

  return (
    <div className="app">
      <Home
        state={state}
        active={!overlay}
        onOpen={(g) => setOverlay({ kind: 'detail', id: g.id })}
        onLaunch={launch}
        onCloseGame={closeGame}
        onToggleFavorite={async (g) => { const n = await api.saveGameSettings(g.id, { favorite: !g.settings.favorite }); if (n) updateGame(n); }}
        onNav={(s) => setOverlay({ kind: s } as Overlay)}
      />
      {detailGame && <GameDetail state={state} game={detailGame} onClose={() => setOverlay(null)} onLaunch={launch} onUpdate={updateGame} toast={toast} />}
      {overlay?.kind === 'controllers' && <Controllers state={state} onClose={() => setOverlay(null)} />}
      {overlay?.kind === 'settings' && <Settings state={state} onOpenProfiles={() => setOverlay({ kind: 'profiles' })} onState={setState} onClose={() => setOverlay(null)} toast={toast} />}
      {overlay?.kind === 'profiles' && <Profiles state={state} startup={overlay.startup} onState={setState} onClose={() => setOverlay(null)} toast={toast} />}
      {overlay?.kind === 'power' && <PowerMenu suspended={state.sessions.length} onClose={() => setOverlay(null)} />}
      {coverGame && cover && (
        <LaunchSplash game={coverGame} phase={cover.phase} store={coverStore} system={state.systems.find((s) => s.id === coverGame.system)} />
      )}
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}

/** Shown above everything while a game starts, resumes or closes. */
function LaunchSplash({ game, phase, store, system }: { game: Game; phase: string; store?: string; system?: AppState['systems'][number] }) {
  const pcStarting = !!store && phase === 'starting';
  // While a PC game is starting, its store may need attention (sign-in, an update): let the player look.
  useLayer((a) => {
    if (a === 'back') { sound.back(); api.peekCover(game.id); }
    else if (a === 'options') { sound.back(); api.closeGame(game.id); }
    return true;
  }, pcStarting);
  return (
    <div className="launch-splash">
      <Cover game={game} system={system} size="lg" />
      <p>{phase === 'closing' ? (store ? 'Closing' : 'Saving and closing') : phase === 'resuming' ? 'Resuming' : 'Starting'} {game.title}</p>
      <span className="spinner" />
      {pcStarting && <p className="muted small">Waiting for {store} to start the game. The first start after an update can take a minute.</p>}
      {phase === 'starting' && !store && <p className="muted small">Hold Back + Start any time to come back here. The game waits in Quick Resume.</p>}
      {pcStarting && <footer className="hints inline"><Hint btn="b" label={`Show ${store}`} /><Hint btn="x" label="Cancel" /></footer>}
    </div>
  );
}

function PowerMenu({ onClose, suspended }: { onClose(): void; suspended: number }) {
  const items = [
    { id: 'sleep', label: 'Sleep' },
    { id: 'restart', label: 'Restart' },
    { id: 'shutdown', label: 'Turn off' },
    { id: 'desktop', label: 'Exit to Windows desktop' },
  ] as const;
  const [i, setI] = useState(0);
  useLayer((a) => {
    if (a === 'back' || a === 'menu') { sound.back(); onClose(); }
    else if (a === 'up' && i > 0) { sound.move(); setI(i - 1); }
    else if (a === 'down' && i < items.length - 1) { sound.move(); setI(i + 1); }
    else if (a === 'confirm') { sound.confirm(); api.power(items[i].id); onClose(); }
  });
  return (
    <div className="overlay modal-wrap">
      <div className="modal">
        <h2>Power</h2>
        {suspended > 0 && <p className="muted small">Restart and Turn off close your {suspended} suspended {suspended === 1 ? 'game' : 'games'} first, saving where supported. Sleep keeps them.</p>}
        {items.map((it, n) => <div key={it.id} className={`menu-item ${n === i ? 'focused' : ''}`}>{it.label}</div>)}
        <footer className="hints inline"><Hint btn="a" label="Select" /><Hint btn="b" label="Cancel" /></footer>
      </div>
    </div>
  );
}
