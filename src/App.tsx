import { useCallback, useEffect, useState } from 'react';
import type { AppState, Game } from './lib/types';
import { api } from './lib/api';
import { useLayer } from './lib/useLayer';
import { sound } from './lib/sound';
import { formatElapsed } from './lib/format';
import { Home } from './screens/Home';
import { GameDetail } from './screens/GameDetail';
import { Controllers } from './screens/Controllers';
import { Settings } from './screens/Settings';
import { Cover, Hint } from './components/common';

type Overlay = null | { kind: 'detail'; id: string } | { kind: 'controllers' } | { kind: 'settings' } | { kind: 'power' };
interface Toast { id: number; text: string; kind: string }

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [launching, setLaunching] = useState<string | null>(null);

  const toast = useCallback((text: string, kind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  useEffect(() => {
    api.state().then(setState);
    const offs = [
      api.onPads((pads) => setState((s) => (s ? { ...s, pads } : s))),
      api.onGameStarted((r) => setState((s) => (s ? { ...s, running: r } : s))),
      api.onGameEnded((r) => {
        setState((s) => s ? { ...s, running: null, games: s.games.map((g) => (g.id === r.gameId ? r.game : g)) } : s);
        if (r.error) toast(`Could not start the game: ${r.error}`, 'error');
        else if (r.seconds < 10) toast('The emulator closed right away. Check its path and settings.', 'error');
        else toast(`Session saved: ${Math.round(r.seconds / 60)} min`);
      }),
      api.onMetaProgress((p) => setState((s) => s ? { ...s, games: s.games.map((g) => (g.id === p.game.id ? p.game : g)) } : s)),
      api.onToast((t) => toast(t.text, t.kind)),
    ];
    return () => offs.forEach((o) => o());
  }, [toast]);

  const updateGame = (g: Game) => setState((s) => (s ? { ...s, games: s.games.map((x) => (x.id === g.id ? g : x)) } : s));

  const launch = async (g: Game) => {
    if (state?.running) {
      if (state.running.gameId !== g.id) toast('Another game is running. Quit it first.', 'error');
      return;
    }
    setLaunching(g.id);
    const r = await api.launch(g.id);
    setTimeout(() => setLaunching(null), r.ok ? 2500 : 0);
    if (!r.ok) toast(r.error || 'Could not start the game', 'error');
  };

  if (!state) return <div className="boot"><div className="boot-logo">Couchbox</div></div>;

  const detailGame = overlay?.kind === 'detail' ? state.games.find((g) => g.id === overlay.id) : undefined;
  const runningGame = state.running ? state.games.find((g) => g.id === state.running!.gameId) : undefined;
  const launchingGame = launching ? state.games.find((g) => g.id === launching) : undefined;

  return (
    <div className="app">
      <Home
        state={state}
        active={!overlay && !runningGame}
        onOpen={(g) => setOverlay({ kind: 'detail', id: g.id })}
        onLaunch={launch}
        onToggleFavorite={async (g) => { const n = await api.saveGameSettings(g.id, { favorite: !g.settings.favorite }); if (n) updateGame(n); }}
        onNav={(s) => setOverlay({ kind: s } as Overlay)}
      />
      {detailGame && !runningGame && <GameDetail state={state} game={detailGame} onClose={() => setOverlay(null)} onLaunch={launch} onUpdate={updateGame} toast={toast} />}
      {overlay?.kind === 'controllers' && <Controllers state={state} onClose={() => setOverlay(null)} />}
      {overlay?.kind === 'settings' && <Settings state={state} onState={setState} onClose={() => setOverlay(null)} toast={toast} />}
      {overlay?.kind === 'power' && <PowerMenu onClose={() => setOverlay(null)} />}
      {runningGame && <Running game={runningGame} state={state} startedAt={state.running!.startedAt} />}
      {launchingGame && !runningGame && <div className="launch-splash"><Cover game={launchingGame} system={state.systems.find((s) => s.id === launchingGame.system)} size="lg" /><p>Starting {launchingGame.title}…</p></div>}
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}

function PowerMenu({ onClose }: { onClose(): void }) {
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
        {items.map((it, n) => <div key={it.id} className={`menu-item ${n === i ? 'focused' : ''}`}>{it.label}</div>)}
        <footer className="hints inline"><Hint btn="a" label="Select" /><Hint btn="b" label="Cancel" /></footer>
      </div>
    </div>
  );
}

/** Shown when the user comes back to Couchbox while a game is still running. */
function Running({ game, state, startedAt }: { game: Game; state: AppState; startedAt: number }) {
  const [now, setNow] = useState(Date.now());
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useLayer((a) => {
    if (a === 'left' || a === 'right') { sound.move(); setI(i ? 0 : 1); }
    else if (a === 'confirm') { sound.confirm(); if (i === 1) api.stopGame(); else api.minimize(); }
  });
  return (
    <div className="overlay running">
      <Cover game={game} system={state.systems.find((s) => s.id === game.system)} size="lg" />
      <div>
        <p className="muted">Now playing</p>
        <h1 className="title">{game.title}</h1>
        <p className="elapsed">{formatElapsed(now - startedAt)}</p>
        <p className="muted">Hold Back + Start on your controller to quit the game.</p>
        <div className="actions">
          <span className={`btn btn-primary ${i === 0 ? 'focused' : ''}`}>Keep playing</span>
          <span className={`btn btn-danger ${i === 1 ? 'focused' : ''}`}>Quit game</span>
        </div>
      </div>
    </div>
  );
}
