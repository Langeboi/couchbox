import { useEffect, useState } from 'react';
import { Clock, Hint, PadStatus } from '../components/common';
import { api } from '../lib/api';
import type { AppState, AudioState, GuideState } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { sound } from '../lib/sound';
import { Controllers } from './Controllers';

export function Guide({ state, guide }: { state: AppState; guide: GuideState }) {
  const [index, setIndex] = useState(0);
  const [pads, setPads] = useState(false);
  const [audio, setAudio] = useState<AudioState | null>();
  const [confirm, setConfirm] = useState(false);
  const game = state.games.find(g => g.id === guide.gameId);
  const change = (a: Parameters<typeof api.audio>[0]) => api.audio(a).then(setAudio).catch(() => setAudio(null));
  useEffect(() => { change('get'); }, []);
  const rows = [
    { label: guide.gameId ? 'Return to game' : 'Back to Couchbox', press: () => api.guide('back') },
    { label: 'Volume', value: audio ? (audio.muted ? 'Muted' : audio.volume + '%') : audio === null ? 'Retry' : 'Connecting…',
      press: () => change(audio ? 'mute' : 'get'), step: (d: number) => change(d > 0 ? 'up' : 'down') },
    { label: 'Audio output', value: audio?.names[audio.index] || 'Refresh devices',
      press: () => change(audio ? 'next' : 'get'), step: (d: number) => change(d > 0 ? 'next' : 'prev') },
    { label: 'Controllers', press: () => setPads(true) },
    ...(guide.gameId && (guide.pc || state.config.quickResume !== false) ? [
      { label: guide.pc ? 'Stop tracking and go Home' : 'Keep suspended and go Home', press: () => api.guide('home') },
    ] : []),
    ...(guide.gameId && !guide.pc ? [
      { label: confirm ? 'Confirm close game' : 'Close game', press: () => confirm ? api.guide('close') : setConfirm(true) },
    ] : []),
  ];
  useLayer(a => {
    if (a === 'back' || a === 'menu') {
      if (confirm) setConfirm(false);
      else api.guide('back');
    } else if (a === 'up' || a === 'down') {
      setConfirm(false);
      setIndex(Math.max(0, Math.min(rows.length - 1, index + (a === 'up' ? -1 : 1))));
      sound.move();
    } else if (a === 'left' || a === 'right') rows[index]?.step?.(a === 'right' ? 1 : -1);
    else if (a === 'confirm') rows[index]?.press();
  }, !pads);
  if (pads) return <div className="guide-pads"><Controllers state={state} onClose={() => setPads(false)} /></div>;
  return <div className="guide-shade">
    <aside className="guide">
      <header><span>Guide</span><PadStatus xpads={state.pads} /><Clock /></header>
      {game && <div className="guide-game">{game.cover && <img src={game.cover} alt="" />}
        <div><h2>{game.title}</h2><span className="muted">{guide.pc ? 'Still running · Pause in the game first' : 'Suspended'}</span></div></div>}
      {rows.map((row, i) => <div key={i} className={'menu-item ' + (index === i ? 'focused' : '')}>
        <span>{row.label}</span>{row.value && <strong>‹ {row.value} ›</strong>}
      </div>)}
      {audio && <div className="guide-level"><i style={{ width: (audio.muted ? 0 : audio.volume) + '%' }} /></div>}
      {audio === null && <p className="muted">Windows audio unavailable. Check your playback device.</p>}
      <footer className="hints inline"><Hint btn="a" label={index === 1 && audio ? 'Mute / unmute' : 'Select'} /><Hint btn="b" label="Back" /></footer>
    </aside>
  </div>;
}
