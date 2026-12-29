import {openConsole} from '../lib/console';
import { SmartLaunch } from './SmartLaunch';
import { useEffect, useMemo, useState } from 'react';
import type { AppState, DisplayMode, Game, GameSettings } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { clickable } from '../lib/mouse';
import { sound } from '../lib/sound';
import { api } from '../lib/api';
import { Choice, Cover, Hint, Stars } from '../components/common';
import { formatAgo, formatPlaytime } from '../lib/format';
import { useCoverColor } from '../lib/color';

interface Props {
  state: AppState;
  game: Game;
  onClose(): void;
  onLaunch(g: Game): void;
  onUpdate(g: Game): void;
  toast(text: string, kind?: string): void;
}

// Emulators that can run each system, for the "Emulator" picker.
const ALTERNATIVES: Record<string, string[]> = {
  ps1: ['duckstation', 'retroarch'],
  psp: ['ppsspp', 'retroarch'],
  nds: ['melonds', 'retroarch'],
  gc: ['dolphin', 'retroarch'],
  wii: ['dolphin', 'retroarch'],
};

const PS3_SCALES = [0, 100, 150, 200, 250, 300];
const SCALES = [1, 2, 3, 4, 5, 6, 8];
const scaleLabel = (s: number) => (s === 1 ? 'Native' : `${s}x (${[0, 480, 720, 1080, 1440, 1800, 2160, 0, 2880][s] || s * 480}p)`);

type Row = { id: string; label: string; value?: string; hint?: string; cycle?: (dir: 1 | -1) => void; press?: () => void; disabled?: boolean };

export function GameDetail({ state, game, onClose, onLaunch, onUpdate, toast }: Props) {
  const sys = state.systems.find((s) => s.id === game.system);
  const tint = useCoverColor(game.cover, sys?.color || '#3a3d44');
  const [modes, setModes] = useState<DisplayMode[]>([]);
  const [focus, setFocus] = useState(0);
  const [smart, setSmart] = useState(false);
  const [busy, setBusy] = useState(false);

  const display = state.displays.find(d => d.id === state.activeDisplay);
  useEffect(() => {
    let active = true;
    setModes([]);
    if (!game.pc) api.displayModes().then(m => { if (active) setModes(m); }).catch(() => {});
    return () => { active = false; };
  }, [state.activeDisplay, display?.width, display?.height, display?.hz, game.pc]);

  const s = game.settings;
  const fixed = game.system === 'switch' || game.system === 'switch2';
  const emuId = (!fixed && s.emulator) || sys?.emulator || '';
  const emu = state.emulators.find((e) => e.id === emuId);
  const emuChoices = ALTERNATIVES[game.system] || [sys?.emulator || ''];

  const save = async (patch: Partial<GameSettings>) => {
    const g = await api.saveGameSettings(game.id, patch);
    if (g) onUpdate(g);
  };

  const outputMode = Object.hasOwn(s.displayModes || {}, state.activeDisplay)
    ? s.displayModes?.[state.activeDisplay] : display?.primary ? s.displayMode : null;
  const modeKey = (m?: DisplayMode | null) => (m ? `${m.width}x${m.height}@${m.hz}` : 'desktop');
  const modeOptions = useMemo(() => [null, ...modes], [modes]);

  const rows: Row[] = [
    { id: 'play', label: state.sessions.some((x) => x.gameId === game.id) ? 'Resume game' : 'Play', press: () => { sound.launch(); onLaunch(game); } },
    {
      id: 'emu', label: 'Emulator', value: (emu?.name || emuId) + (emu?.path ? '' : ' (not installed)'),
      hint: emuChoices.length > 1 ? 'Left/right to change' : undefined,
      cycle: emuChoices.length > 1 ? (d) => {
        const i = emuChoices.indexOf(emuId);
        save({ emulator: emuChoices[(i + d + emuChoices.length) % emuChoices.length] });
      } : undefined,
    },
    emuId === 'rpcs3' && emu?.supportsScale ? {
      id: 'scale', label: 'Internal resolution',
      value: s.rpcs3Scale ? `${s.rpcs3Scale}%` : 'RPCS3 default',
      hint: 'Applies at next boot. Strict rendering keeps the game’s own setting.',
      cycle: (d) => {
        const i = PS3_SCALES.indexOf(s.rpcs3Scale || 0);
        save({ performance:'Custom', rpcs3Scale: PS3_SCALES[Math.max(0, Math.min(PS3_SCALES.length - 1, i + d))] });
      },
    } : {
      id: 'scale', label: 'Internal resolution', value: emu?.supportsScale ? scaleLabel(s.scale || 1) : 'Set inside the emulator',
      hint: emu?.supportsScale ? 'Rendering resolution inside the emulator' : emu?.notes || `${emu?.name || 'This emulator'} has no command line option for this`,
      disabled: !emu?.supportsScale,
      cycle: emu?.supportsScale ? (d) => {
        const i = SCALES.indexOf(s.scale || 1);
        save({ performance:'Custom', scale: SCALES[Math.max(0, Math.min(SCALES.length - 1, i + d))] });
      } : undefined,
    },
    {
      id: 'display', label: 'Emulator output', value: outputMode ? `${outputMode.width} × ${outputMode.height} @ ${outputMode.hz} Hz` : 'Desktop default',
      hint: (display?.name || 'Current display') + ' · Temporary override for this screen only',
      cycle: modeOptions.length > 1 ? (d) => {
        const i = modeOptions.findIndex((m) => modeKey(m) === modeKey(outputMode));
        const n = modeOptions[(i + d + modeOptions.length) % modeOptions.length];
        save({ performance:'Custom', displayModes: { ...s.displayModes, [state.activeDisplay]: n } });
      } : undefined,
    },
    {
      id: 'resume', label: 'Continue where I left off', value: emu?.savesOnClose ? (s.resumeFromSave === false ? 'Off' : 'On') : 'Not supported',
      hint: emuId === 'pcsx2' ? 'Enable Save State On Shutdown in PCSX2. A clean exit lets Couchbox resume this game next time.' : emu?.savesOnClose ? `${emu.name} saves a resume state when the game is closed and loads it next time, even after a restart` : 'Quick Resume still keeps this game in memory while the PC is on',
      disabled: !emu?.savesOnClose,
      cycle: emu?.savesOnClose ? () => save({ resumeFromSave: s.resumeFromSave === false }) : undefined,
      press: emu?.savesOnClose ? () => save({ resumeFromSave: s.resumeFromSave === false }) : undefined,
    },
    { id: 'fav', label: 'Favorite', value: s.favorite ? 'Yes' : 'No', cycle: () => save({ favorite: !s.favorite }), press: () => save({ favorite: !s.favorite }) },
    {
      id: 'refresh', label: 'Refresh game info', value: busy ? 'Loading…' : '', hint: 'Look the game up again on IGDB',
      press: async () => {
        if (!state.config.igdb.clientId) { toast('Add your IGDB keys in Settings first.', 'error'); return; }
        setBusy(true);
        try { const g = await api.fetchMetadata(game.id); if (g) onUpdate(g); toast(g?.meta?.found ? 'Game info updated' : 'No match found on IGDB'); }
        catch (e) { toast(String((e as Error).message || e), 'error'); }
        setBusy(false);
      },
    },
  ];

  if (!game.pc) rows.splice(1,0,{id:'tools',label:'Game controls',value:s.performance || 'Custom',hint:'Performance, mods and Quick Resume',press:()=>{openConsole(game);}});
  if (game.pc) {
    rows.splice(1, 4,
      { id: 'smart', label: 'Smart Launch', value: (s.launcherMode === 'show' ? 'Show launcher' : game.launcherSkip ? 'Skip launcher' : 'Automatic') + '  ›',
        hint: 'Startup windows, controller mouse and display', press: () => setSmart(true) },
      { id: 'store', label: game.system === 'port' ? 'Type' : 'Launcher', value: game.system === 'port' ? 'Standalone PC port' : sys?.name, hint: 'Quit inside the game to return. Quick Resume is for emulators.' });
  }

  useLayer((a) => {
    if (a === 'back') { sound.back(); onClose(); return; }
    if (a === 'up' && focus > 0) { sound.move(); setFocus(focus - 1); }
    else if (a === 'down' && focus < rows.length - 1) { sound.move(); setFocus(focus + 1); }
    else if ((a === 'left' || a === 'right') && rows[focus].cycle) { sound.move(); rows[focus].cycle!(a === 'right' ? 1 : -1); }
    else if (a === 'confirm') { const r = rows[focus]; if (r.press) { sound.confirm(); r.press(); } else if (r.cycle) { sound.move(); r.cycle(1); } }
    else if (a === 'menu') { /* swallow: power menu only from home */ }
  }, !smart);

  const meta = game.meta;
  return (
    <div className="overlay detail">
      <div className="detail-bg">{game.hero && <img className="scene" src={game.hero} alt="" />}<div className="hero-tint" style={{ background: `radial-gradient(ellipse 60% 60% at 15% 30%, ${tint} 0%, transparent 100%)` }} /></div>
      <div className="detail-body">
        <div className="detail-left">
          <Cover game={game} system={sys} size="lg" />
          <div className="stat-grid">
            <div className="stat"><span className="stat-v">{formatPlaytime(game.playtime.seconds)}</span><span className="stat-l">Time played</span></div>
            <div className="stat"><span className="stat-v">{formatAgo(game.playtime.lastPlayed)}</span><span className="stat-l">Last played</span></div>
            <div className="stat"><span className="stat-v">{game.playtime.sessions}</span><span className="stat-l">Sessions</span></div>
          </div>
        </div>
        <div className="detail-right">
          <h1 className="title">{game.title}</h1>
          <div className="meta-line">
            <span className="pill" style={{ borderColor: sys?.color }}>{sys?.name}</span>
            {meta?.year && <span>{meta.year}</span>}
            {meta?.developer && <span>{meta.developer}</span>}
            <Stars rating={meta?.rating} />
            {meta?.ratingCount ? <span className="muted small">{meta.ratingCount} ratings</span> : null}
          </div>
          {meta?.genres?.length ? <div className="chips">{[...meta.genres, ...(meta.modes || [])].map((g) => <span key={g} className="chip">{g}</span>)}</div> : null}
          <p className="desc long">{meta?.description || 'No description yet.'}</p>

          <div className="settings-list">
            {rows.map((r, i) => (
              <div key={r.id} {...clickable(() => setFocus(i))} className={`setting ${i === focus ? 'focused' : ''} ${r.id === 'play' ? 'setting-play' : ''} ${r.disabled ? 'disabled' : ''}`}>
                <span className="setting-label">{r.label}</span>
                {r.value !== undefined && <span className="setting-value">{r.cycle && !r.disabled && r.id !== 'fav' && r.id !== 'resume' ? <Choice>{r.value}</Choice> : r.value}</span>}
                {i === focus && r.hint && <span className="setting-hint">{r.hint}</span>}
              </div>
            ))}
          </div>
          <p className="muted small file">{game.file}</p>
        </div>
      </div>
      <footer className="hints">
        <Hint btn="a" label="Select" />
        <Hint btn="b" label="Back" />
      </footer>
      {smart && <SmartLaunch state={state} game={game} save={save} onClose={() => setSmart(false)} />}
    </div>
  );
}
