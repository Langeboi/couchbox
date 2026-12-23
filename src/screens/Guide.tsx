import {openConsole} from '../lib/console';
import { useEffect, useState } from 'react';
import { Clock, Hint, PadStatus, NavIcon } from '../components/common';
import { api } from '../lib/api';
import type { AppState, AudioState, GuideState, OverlaySettings, Reading } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { clickable, send, wheel } from '../lib/mouse';
import { sound } from '../lib/sound';
import { PerfOverlay, STYLES } from '../components/PerfOverlay';
import { Controllers } from './Controllers';
import { OverlaySetup, step } from './OverlaySetup';

export function Guide({ state, guide, onState }: { state: AppState; guide: GuideState; onState(s: AppState): void }) {
  const [index, setIndex] = useState(0);
  const [pads, setPads] = useState(false);
  const [audio, setAudio] = useState<AudioState | null>();
  const [confirm, setConfirm] = useState(false);
  const [setup, setSetup] = useState(false);
  const [reading, setReading] = useState<Reading | null>(null);
  const overlay = state.config.overlay;
  const saveOverlay = (patch: Partial<OverlaySettings>) => {
    const next = { ...overlay, ...patch };
    onState({ ...state, config: { ...state.config, overlay: next } }); // show it right away
    api.saveConfig({ overlay: next }).then(onState).catch(() => onState(state));
  };
  useEffect(() => api.onOverlay(v => setReading(v.reading)), []);
  const game = state.games.find(g => g.id === guide.gameId);
  const change = (a: Parameters<typeof api.audio>[0]) => api.audio(a).then(setAudio).catch(() => setAudio(null));
  useEffect(() => { change('get'); }, []);
  const rows = [
    { id: 'back', label: guide.gameId ? 'Return to game' : 'Back to Couchbox', press: () => api.guide('back') },
    { id: 'volume', label: 'Volume', value: audio ? (audio.muted ? 'Muted' : audio.volume + '%') : audio === null ? 'Retry' : 'Connecting…',
      press: () => change(audio ? 'mute' : 'get'), step: (d: number) => change(d > 0 ? 'up' : 'down') },
    { id: 'output', label: 'Audio output', value: audio?.names[audio.index] || 'Refresh devices',
      press: () => change(audio ? 'next' : 'get'), step: (d: number) => change(d > 0 ? 'next' : 'prev') },
    { id: 'controllers', label: 'Controllers', press: () => setPads(true) },
    { id: 'perf', label: 'Performance overlay', value: STYLES.find(s => s.id === overlay.style)?.name,
      press: () => setSetup(true), step: (d: number) => saveOverlay({ style: step(STYLES, overlay.style, d) }) },
    {id:'settings',label:game && !game.pc?'Game controls':'Console center',press:()=>openConsole(game?.pc?undefined:game)},
    ...(guide.pc && guide.stage === 'playing' ? [
      { id: 'mouse', label: 'Use controller mouse', value: 'For a missed setup window', press: () => api.guide('assist') },
    ] : []),
    ...(guide.pc && guide.stage === 'launcher' ? [
      { id: 'mouse', label: 'Mark as playing', value: 'Game windows only', press: () => api.guide('play') },
    ] : []),
    ...(guide.gameId && (guide.pc || state.config.quickResume !== false) ? [
      { id: 'home', label: guide.pc ? 'Stop tracking and go Home' : 'Keep suspended and go Home', press: () => api.guide('home') },
    ] : []),
    ...(guide.gameId && !guide.pc ? [
      { id: 'close', label: confirm ? 'Confirm close game' : 'Close game', press: () => confirm ? api.guide('close') : setConfirm(true) },
    ] : []),
  ];
  useLayer(a => {
    if (a === 'back' || a === 'menu') {
      if (confirm) setConfirm(false);
      else api.guide('back');
    } else if (a === 'left' || a === 'right') {
      setConfirm(false);
      setIndex(Math.max(0, Math.min(rows.length - 1, index + (a === 'left' ? -1 : 1))));
      sound.move();
    } else if (a === 'up' || a === 'down') rows[index]?.step?.(a === 'up' ? 1 : -1);
    else if (a === 'confirm') rows[index]?.press();
  }, !pads && !setup);
  if (pads) return <div className="guide-pads"><Controllers state={state} onClose={() => setPads(false)} /></div>;
  const row = rows[index] || rows[0];
  const previewing = setup || row.id === 'perf';
  const preview = previewing && <div className={'perf-preview ' + overlay.position}>
    <div className={'perf-' + overlay.size}><PerfOverlay settings={overlay} reading={reading} /></div>
  </div>;
  if (setup) return <div className="guide-shade">
    <OverlaySetup settings={overlay} reading={reading} save={saveOverlay} onClose={() => setSetup(false)} />
    {preview}
  </div>;
  return <div className="guide-shade">
    {preview}
    <aside className={'guide' + (previewing && overlay.style !== 'off' ? ' previewing' : '')}>
      <header><span>Control center</span><PadStatus xpads={state.pads} /><Clock /></header>
      <section className="guide-dock" onWheel={row.id === 'volume' ? wheel('up', 'down') : undefined}>
        {game && <div className="guide-game">{game.cover && <img src={game.cover} alt="" />}
          <div><h2>{game.title}</h2><span>{guide.pc ? 'Still running · Pause in the game first' : 'Suspended'}</span></div></div>}
        <div className="guide-selection">
          <div><strong>{row.label}</strong><span>{row.value}</span></div>
          {row.id === 'volume' && audio && <div className="guide-level"><i style={{ width: audio.volume + '%', opacity: audio.muted ? .35 : 1 }} /></div>}
          {(row.id === 'volume' || row.id === 'output') && audio === null && <p>Windows audio unavailable. Check your playback device.</p>}
        </div>
        <div className="guide-icons">
          {rows.map((r, i) => <span key={r.id} {...clickable(() => { if (i !== index) setConfirm(false); setIndex(i); })} aria-label={r.label} className={index === i ? 'focused' : ''}>
            <NavIcon id={r.id === 'volume' && audio?.muted ? 'muted' : r.id} />
          </span>)}
        </div>
        <footer className="hints inline">{row.step && <span className="hint"><span className="guide-step" data-click="" onClick={() => send('up')}>↑</span><span className="guide-step" data-click="" onClick={() => send('down')}>↓</span>Adjust</span>}<Hint btn="a" label={row.id === 'volume' && audio ? (audio.muted ? 'Unmute' : 'Mute') : row.id === 'perf' ? 'Customize' : 'Select'} /><Hint btn="b" label="Back" /></footer>
      </section>
    </aside>
  </div>;
}
