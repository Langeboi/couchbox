import {ConsoleCenter} from './screens/ConsoleCenter';
import {monitor, interrupted} from './lib/console';
import {dispatch,navigation,setSwap,type Action} from './lib/input';
import { Wave } from './components/Wave';
import { useCallback, useEffect, useState } from 'react';
import type { AppState, Game, GuideState } from './lib/types';
import { api, isPreview } from './lib/api';
import { useLayer } from './lib/useLayer';
import { clickable, closeOutside } from './lib/mouse';
import { sound } from './lib/sound';
import { Guide } from './screens/Guide';
import { Downloads } from './screens/Downloads';
import { Home } from './screens/Home';
import { GameDetail } from './screens/GameDetail';
import { Controllers } from './screens/Controllers';
import { Settings } from './screens/Settings';
import { Profiles } from './screens/Profiles';
import { Cover, Hint } from './components/common';

type Overlay = null | { kind: 'downloads' } | { kind: 'detail'; id: string } | { kind: 'controllers' } | { kind: 'settings' } | { kind: 'power' } | { kind: 'profiles'; startup?: boolean };
interface Toast { id: number; text: string; kind: string }

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [guide, setGuide] = useState<GuideState | null>(null);
  const [panel,setPanel]=useState<string|null>(null);
  const [starting, setStarting] = useState(true);
  const [toasts, setToasts] = useState<Toast[]>([]);
  // Loading screen shown above everything while a game starts, resumes or closes.
  const [cover, setCover] = useState<{ phase: string; gameId: string } | null>(null);

  const toast = useCallback((text: string, kind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  useEffect(monitor,[]);
  useEffect(()=>{
    if(!state)return;
    const profile=state.activeProfile;
    return api.onSessions(sessions=>{
      const key='sessions:'+profile;
      const ids=new Set(interrupted(profile));
      for(const s of sessions)ids.add(s.gameId);
      localStorage.setItem(key,JSON.stringify([...ids]));
    });
  },[state?.activeProfile]);
  useEffect(()=>{
    if(!state)return;
    const profile=state.activeProfile;
    return api.onGameEnded(({gameId})=>{
      localStorage.setItem('sessions:'+profile,JSON.stringify(interrupted(profile).filter(x=>x!==gameId)));
    });
  },[state?.activeProfile]);
  useEffect(()=>{
    const show=(e:Event)=>setPanel((e as CustomEvent<string>).detail);
    window.addEventListener('console-panel',show);
    return ()=>window.removeEventListener('console-panel',show);
  },[]);
  useEffect(()=>{
    navigation.threshold=state?.config.deadZone??.55;
    navigation.leader=state?.config.leader??-1;
    setSwap((guide?.gameId?state?.games.find(g=>g.id===guide.gameId)?.settings.swapButtons:undefined)??state?.config.swapButtons??false);
  },[state?.config,state?.games,guide]);
  useEffect(()=>api.onRemote(({key,text})=>{
    if(key==='text'){
      try{window.dispatchEvent(new CustomEvent('remote-search',{detail:decodeURIComponent(text)}));}catch{/* incomplete encoding */}
    }else if(key==='details'){
      if(!guide&&!overlay&&panel===null&&!cover)setOverlay({kind:'detail',id:text});
    }else if(key==='power'){
      if(!guide&&!overlay&&panel===null&&!cover)setOverlay({kind:'power'});
    }else if(!(key==='confirm' && overlay?.kind==='power'))dispatch(key as Action);
  }),[guide,overlay,panel,cover]);
  useEffect(() => {
    const low=new Set<number>();
    const timer = setTimeout(() => setStarting(false), 1850);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Home' && !e.repeat && !(e.target instanceof HTMLInputElement)) api.guide('toggle');
    };
    window.addEventListener('keydown', key);
    api.state().then((s) => {
      if (s.config.bootAnimation === false || matchMedia('(prefers-reduced-motion: reduce)').matches) setStarting(false);
      setState(s);
      if (s.config.askProfileOnStart && s.profiles.length > 1) setOverlay({ kind: 'profiles', startup: true });
    });
    const offs = [
      api.onGuide(g => {
        if (g) setStarting(false);
        setPanel(null);setGuide(g);
      }),
      api.onState((s) => setState(s)),
      api.onCover((c) => setCover(c.phase === 'ready' || c.phase === 'done' ? null : c)),
      api.onDisplays(displays => setState(s => s ? { ...s, ...displays } : s)),
      api.onNas((nas) => setState((s) => (s ? { ...s, nas } : s))),
      api.onPads((pads) => {
        for(const p of pads){
          if(p.connected && ['low','empty'].includes(p.level)){
            if(!low.has(p.slot))toast('Controller '+(p.slot+1)+' · low battery');
            low.add(p.slot);
          }else low.delete(p.slot);
        }
        setState(s=>s?{...s,pads}:s);
      }),
      api.onSessions((sessions) => setState((s) => (s ? { ...s, sessions } : s))),
      api.onHome(() => {setPanel(null);setOverlay(null);}),
      api.onGameEnded((r) => {
        setState((s) => s ? { ...s, games: s.games.map((g) => (g.id === r.gameId ? r.game : g)) } : s);
        if (r.error) toast(`Could not start the game: ${r.error}`, 'error');
        else if (r.game.pc) toast('Back in Couchbox · ' + r.game.title);
        else if (r.seconds < 10) toast('The game closed right away. Check the emulator path and settings.', 'error');
        else toast(`${r.game.title} closed · ${Math.max(1, Math.round(r.seconds / 60))} min played`);
      }),
      api.onMetaProgress((p) => setState((s) => s ? { ...s, games: s.games.map((g) => (g.id === p.game.id ? p.game : g)) } : s)),
      api.onToast((t) => toast(t.text, t.kind)),
    ];
    return () => { clearTimeout(timer); window.removeEventListener('keydown', key); offs.forEach(o => o()); };
  }, [toast]);

  const updateGame = (g: Game) => setState((s) => (s ? { ...s, games: s.games.map((x) => (x.id === g.id ? g : x)) } : s));

  const launch = async (g: Game) => {
    const existing = state?.sessions.find((s) => s.gameId === g.id);
    if (existing?.state === 'closing') return;
    setCover({ phase: existing ? 'resuming' : 'starting', gameId: g.id });
    const r = await api.launch(g.id).catch(() => ({ ok: false, error: 'Could not contact the launcher.' }));
    if (!r.ok) { setCover(null); toast(r.error || 'Could not start the game', 'error'); }
    else if (isPreview) setTimeout(() => setCover(null), 2500); // browser preview
  };

  const closeGame = (g: Game) => { api.closeGame(g.id); toast(`Closing ${g.title}…`); };

  useLayer(() => true, !!cover);

  useLayer(() => setStarting(false), starting);
  if (!state || starting) return (
    <div className="boot intro" onClick={() => setStarting(false)}>
      <Wave />
      <div className="brand-mark"><i /><i /><i /></div>
      <div className="boot-word">couchbox</div>
    </div>
  );

  const detailGame = overlay?.kind === 'detail' ? state.games.find((g) => g.id === overlay.id) : undefined;
  const coverGame = cover ? state.games.find((g) => g.id === cover.gameId) : undefined;

  return (
    <div className="app">
      <Home
        state={state}
        active={!overlay && !cover && !guide}
        onOpen={(g) => setOverlay({ kind: 'detail', id: g.id })}
        onLaunch={launch}
        onCloseGame={closeGame}
        onToggleFavorite={async (g) => { const n = await api.saveGameSettings(g.id, { favorite: !g.settings.favorite }); if (n) updateGame(n); }}
        onNav={(s) => s === 'guide' ? api.guide('toggle') : setOverlay({ kind: s } as Overlay)}
      />
      {detailGame && <GameDetail state={state} game={detailGame} onClose={() => setOverlay(null)} onLaunch={launch} onUpdate={updateGame} toast={toast} />}
      {overlay?.kind === 'downloads' && <Downloads games={state.games} onClose={() => setOverlay(null)} />}
      {overlay?.kind === 'controllers' && <Controllers state={state} onClose={() => setOverlay(null)} />}
      {overlay?.kind === 'settings' && <Settings state={state} onOpenProfiles={() => setOverlay({ kind: 'profiles' })} onState={setState} onClose={() => setOverlay(null)} toast={toast} />}
      {overlay?.kind === 'profiles' && <Profiles state={state} startup={overlay.startup} onState={setState} onClose={() => setOverlay(null)} toast={toast} />}
      {overlay?.kind === 'power' && <PowerMenu suspended={state.sessions.length} onClose={() => setOverlay(null)} />}
      {guide && <Guide onState={setState} state={state} guide={guide} />}
      {panel!==null&&<ConsoleCenter state={state} game={state.games.find(g=>g.id===panel)} guide={!!guide?.gameId} close={()=>setPanel(null)} update={setState} play={async g=>{if(guide)await api.guide('back');setOverlay(null);launch(g);}}/>}
      {coverGame && cover && (
        <div className="launch-splash">
          {coverGame.pc && coverGame.hero && <img className="launch-art" src={coverGame.hero} alt="" />}
          <Cover game={coverGame} system={state.systems.find((s) => s.id === coverGame.system)} size="lg" />
          <p>{cover.phase === 'closing' ? 'Saving and closing' : cover.phase === 'resuming' ? 'Resuming' : 'Starting'} {coverGame.title}</p>
          <span className="spinner" />
          {cover.phase === 'starting' && <p className="muted small">{coverGame.pc ? 'Hold Back + Start or press Ctrl+Alt+H to return Home.' : 'Hold Back + Start to return to Couchbox.'}</p>}
          {coverGame.pc && coverGame.settings.launcherMouse !== false && <div className="launch-tips">
            <span>In the launcher</span><Hint btn="a" padOnly label="Click" /><Hint btn="b" padOnly label="Right click" />
            <Hint btn="y" padOnly label="Keyboard" /><Hint btn="menu" padOnly label="Home" />
          </div>}
        </div>
      )}
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}

function PowerMenu({ onClose, suspended }: { onClose(): void; suspended: number }) {
  const items = [
    { id: 'sleep', label: 'Sleep' },
    { id: 'hibernate', label: 'Hibernate' },
    { id: 'restart', label: 'Restart' },
    { id: 'shutdown', label: 'Turn off' },
    { id: 'desktop', label: 'Exit to Windows desktop' },
  ] as const;
  const [i, setI] = useState(0);
  const [armed,arm]=useState(false);
  useLayer((a) => {
    if(a!=='confirm')arm(false);
    if (a === 'back' || a === 'menu') { sound.back(); onClose(); }
    else if (a === 'up' && i > 0) { sound.move(); setI(i - 1); }
    else if (a === 'down' && i < items.length - 1) { sound.move(); setI(i + 1); }
    else if (a === 'confirm') { if(!armed){arm(true);return;} sound.confirm(); api.power(items[i].id); onClose(); }
  });
  return (
    <div className="overlay modal-wrap" {...closeOutside}>
      <div className="modal">
        <h2>Power</h2>
        {suspended > 0 && <p className="muted small">Restart and Turn off close your {suspended} suspended {suspended === 1 ? 'game' : 'games'} first, saving where supported. Sleep keeps them.</p>}
        {items.map((it, n) => <div key={it.id} {...clickable(() => {if(n!==i)arm(false);setI(n);})} className={`menu-item ${n === i ? 'focused' : ''}`}>{n===i&&armed?'Confirm · ':''}{it.label}</div>)}
        <footer className="hints inline"><Hint btn="a" label="Select" /><Hint btn="b" label="Cancel" /></footer>
      </div>
    </div>
  );
}
