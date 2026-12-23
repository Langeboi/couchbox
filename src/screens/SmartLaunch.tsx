import { useState } from 'react';
import { Choice, Hint } from '../components/common';
import { Keyboard } from '../components/Keyboard';
import type { AppState, Game, GameSettings } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { clickable, closeOutside } from '../lib/mouse';
import { sound } from '../lib/sound';

interface Props {
  state: AppState;
  game: Game;
  save(patch: Partial<GameSettings>): Promise<void>;
  onClose(): void;
}

export function SmartLaunch({ state, game, save, onClose }: Props) {
  const s = game.settings;
  const [focus, move] = useState(0);
  const [draft, edit] = useState<string | null>(null);
  const [error, setError] = useState('');
  const show = s.launcherMode === 'show';
  const screens = [{ id: null, name: 'Game default' }, { id: 'couchbox' as const, name: 'Follow Couchbox' }, ...state.displays];
  const screen = screens.findIndex(d => d.id === (s.pcDisplay ?? null));
  const change = async (patch: Partial<GameSettings>) => {
    setError('');
    try { await save(patch); edit(null); }
    catch { setError('Could not save this setting. Please try again.'); }
  };
  const submit = () => {
    const value = draft?.trim() || '';
    if (value && !/^[+-][a-zA-Z0-9._+= -]*$/.test(value)) {
      setError('Start with - or +. Use letters, numbers, spaces, dots, underscores or =.');
      return;
    }
    change({ steamArgs: value });
  };
  const rows = [
    { label: 'Startup', value: show ? 'Show launcher' : (game.launcherSkip ? 'Skip launcher' : 'Automatic'),
      hint: show ? 'Use the normal store launch and show the first setup window. Press Square or X if the game is already running.'
        : game.launcherSkip ? 'Steam will pass ' + game.launcherSkip + ' to this game. Choose Show launcher to change settings.'
          : 'Keep the artwork up during startup and reveal windows that need input. Choose Show launcher if a setup screen goes undetected.',
      run: () => change({ launcherMode: show ? 'auto' : 'show' }) },
    { label: 'Controller mouse', value: s.launcherMouse === false ? 'Off' : 'Automatic',
      hint: 'Use the sticks to move and scroll in launcher windows. Mouse controls stop when gameplay begins.',
      run: () => change({ launcherMouse: s.launcherMouse === false }) },
    { label: 'Preferred display', value: screens[screen]?.name || 'Offline · Primary display',
      hint: screen > 1 ? state.displays[screen - 2].width + ' × ' + state.displays[screen - 2].height + ' · Some games manage their own window position.'
        : 'Move the game and its setup window to this display when supported. Windows keeps its primary display.',
      run: (d: number) => change({ pcDisplay: screens[(Math.max(0, screen) + d + screens.length) % screens.length].id }) },
    { label: 'Borderless fullscreen', value: s.borderless ? 'On' : 'Game default',
      hint: 'Fit a windowed game to the display after startup. Exclusive fullscreen and protected windows may ignore this.',
      run: () => change({ borderless: !s.borderless }) },
    ...(game.system === 'steam' ? [{ label: 'Steam launch options', value: s.steamArgs || 'None',
      hint: 'Add game flags such as -windowed. Clear and save to remove them. Steam may ask you to confirm launch options.',
      run: () => { setError(''); edit(s.steamArgs || ''); } }] : []),
  ];
  useLayer(a => {
    if (a === 'back') { sound.back(); onClose(); }
    else if (a === 'up' || a === 'down') {
      sound.move(); setError(''); move(Math.min(rows.length - 1, Math.max(0, focus + (a === 'up' ? -1 : 1))));
    } else if (a === 'confirm' || a === 'left' || a === 'right') {
      sound.confirm(); rows[focus].run(a === 'left' ? -1 : 1);
    }
  }, draft === null);
  return <div className="side-panel-wrap smart-launch" {...closeOutside}>
    <aside className="side-panel">
      <h2>Smart Launch</h2>
      <div className="launch-title">{game.title}</div>
      {rows.map((r, i) => <div key={r.label} {...clickable(() => { move(i); if (i !== focus) setError(''); })} className={'setting' + (i === focus ? ' focused' : '')}>
        <span>{r.label}</span><span className="launch-choice">{i < 4 ? <Choice>{r.value}</Choice> : r.value}</span>
      </div>)}
      <p className="launch-help">{rows[focus].hint}</p>
      {s.launcherMouse !== false && <div className="launch-controls">
        <h3>In the launcher</h3>
        <span>Left stick · Move</span><span>Right stick · Scroll</span>
        <Hint btn="a" padOnly label="Click" /><Hint btn="b" padOnly label="Right click" />
        <Hint btn="y" padOnly label="Windows keyboard" /><Hint btn="x" padOnly label="Mark as playing" />
        <Hint btn="menu" padOnly label="Return Home" />
      </div>}
      {draft === null && error && <p role="alert">{error}</p>}
      <footer className="hints"><Hint btn="a" label="Change" /><Hint btn="b" label="Back" /></footer>
    </aside>
    {draft !== null && <div className="steam-editor">
      <Keyboard value={draft} placeholder="Launch options" doneLabel="Save" flags
        onChange={v => { edit(v.slice(0, 200)); setError(''); }}
        onCancel={() => { edit(null); setError(''); }} onClose={submit} />
      {error && <p role="alert">{error}</p>}
    </div>}
  </div>;
}
