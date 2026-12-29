import {openConsole} from '../lib/console';
import { useEffect, useRef, useState } from 'react';
import type { AppState, Config, UpdateState } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { clickable } from '../lib/mouse';
import { sound } from '../lib/sound';
import { api, isPreview } from '../lib/api';
import { Choice, Hint } from '../components/common';
import { STYLES } from '../components/PerfOverlay';
import { step } from './OverlaySetup';

interface Props {
  onOpenProfiles(): void;
  state: AppState;
  onState(s: AppState): void;
  onClose(): void;
  toast(text: string, kind?: string): void;
}

type Row =
  | { kind: 'header'; label: string }
  | { kind: 'text'; id: string; label: string; value: string; secret?: boolean; placeholder?: string; save(v: string): Promise<void> | void }
  | { kind: 'toggle'; id: string; label: string; value: boolean; hint?: string; save(v: boolean): Promise<void> | void }
  | { kind: 'action'; id: string; label: string; hint?: string; step?(d: number): void; run(): Promise<void> | void }
  | { kind: 'info'; id: string; label: string; value: string; ok?: boolean };

export function Settings({ state, onState, onClose, toast, onOpenProfiles }: Props) {
  const [focus, setFocus] = useState(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const cfg = state.config;
  const [update, setUpdate] = useState<UpdateState>({ phase: 'idle' });
  useEffect(() => {
    api.updates('status').then(setUpdate);
    const off = api.onUpdate(setUpdate);
    const end = api.onBatchEnded(() => setProgress(null));
    return () => { off(); end(); };
  }, []);
  const updateHint = {
    idle: 'GitHub Releases', unavailable: 'Unavailable for this build', checking: 'Checking…',
    downloading: 'Downloading ' + update.percent + '%', ready: 'Version ' + update.version,
    installing: 'Restarting…', failed: update.message, current: 'Up to date',
  }[update.phase];

  const saveCfg = async (patch: Partial<Config>) => onState(await api.saveConfig(patch));

  useEffect(() => api.onMetaProgress((p) => setProgress(p.done === p.total ? null : `Fetching game info ${p.done}/${p.total}: ${p.game.title}`)), []);

  const targets = [null, ...state.displays.map(d => d.id)];
  const selected = targets.indexOf(cfg.displayId ?? null);
  const output = state.displays.find(d => d.id === state.activeDisplay);
  const label = selected < 0 ? 'Preferred screen offline' : selected === 0 ? 'Windows primary' : output?.name;
  const size = output ? output.width + ' × ' + output.height + (output.hz ? ' · ' + output.hz + ' Hz' : '') : '';
  const choose = (step: number) => saveCfg({ displayId: targets[(selected + step + targets.length) % targets.length] })
    .catch(() => toast('Could not switch displays. Check your connection.', 'error'));

  const failed = (e: unknown) => toast(String((e as Error)?.message || e), 'error');

  const rows: Row[] = [
    { kind: 'header', label: 'Display' },
    { kind: 'action', id: 'output', label: 'Couchbox display', hint: label + '  ·  ' + size, step: choose, run: () => choose(1) },
    { kind: 'info', id: 'screen', label: 'Current output', value: (output?.name || 'Desktop') + '  ·  Native desktop mode' },
    { kind: 'action', id: 'overlay', label: 'Performance overlay', hint: STYLES.find(s => s.id === cfg.overlay.style)?.name + '  ·  Customize in the control center',
      run: () => saveCfg({ overlay: { ...cfg.overlay, style: step(STYLES, cfg.overlay.style, 1) } }) },
    { kind: 'header', label: 'Library' },
    { kind: 'text', id: 'steamRoot', label: 'Steam folder', value: cfg.steamRoot || '', placeholder: 'Automatic · folder containing Steam.exe', save: v => saveCfg({ steamRoot: v.trim() }) },
    { kind: 'text', id: 'romRoot', label: 'Games folder', value: cfg.romRoot, save: (v) => saveCfg({ romRoot: v }) },
    { kind: 'text', id: 'portRoot', label: 'PC ports folder', value: cfg.portRoot || '', placeholder: 'Folder with ports that include a couchbox.json', save: (v) => saveCfg({ portRoot: v.trim() }) },
    { kind: 'text', id: 'emulatorRoot', label: 'Emulators folder', value: cfg.emulatorRoot, save: (v) => saveCfg({ emulatorRoot: v }) },
    {
      kind: 'action', id: 'rescan', label: 'Rescan games', hint: `${state.games.length} games found`,
      run: async () => { const s = await api.rescan(); onState(s); toast(`Found ${s.games.length} games`); },
    },
    { kind: 'header', label: 'Game info (IGDB)' },
    { kind: 'toggle', id: 'autoMetadata', label: 'Automatically fetch missing info and artwork', value: cfg.autoMetadata !== false, hint: 'Search IGDB on startup and rescan', save: v => saveCfg({ autoMetadata: v }) },
    { kind: 'text', id: 'igdbId', label: 'Twitch client ID', value: cfg.igdb.clientId, placeholder: 'From dev.twitch.tv/console', save: (v) => saveCfg({ igdb: { ...cfg.igdb, clientId: v.trim() } }) },
    { kind: 'text', id: 'igdbSecret', label: 'Twitch client secret', value: cfg.igdb.clientSecret, secret: true, save: (v) => saveCfg({ igdb: { ...cfg.igdb, clientSecret: v.trim() } }) },
    {
      kind: 'action', id: 'fetch', label: 'Download missing game info', hint: 'Descriptions, ratings, covers and artwork',
      run: async () => {
        setProgress('Starting…');
        const r = await api.fetchAllMetadata(false);
        setProgress(null);
        if (r.ok) { onState(await api.state()); if (!r.count && !r.cancelled) toast('Game info is up to date'); } else toast(r.error || 'Failed', 'error');
      },
    },
    { kind: 'header', label: 'Profiles & saves' },
    { kind: 'action', id: 'profiles', label: 'Manage profiles', hint: `${state.profiles.length} ${state.profiles.length === 1 ? 'profile' : 'profiles'}`, run: () => onOpenProfiles() },
    { kind: 'toggle', id: 'ask', label: 'Ask who’s playing at startup', value: cfg.askProfileOnStart !== false, save: (v) => saveCfg({ askProfileOnStart: v }) },
    { kind: 'toggle', id: 'sep', label: 'Separate saves for each profile', value: cfg.separateSaves !== false, save: (v) => saveCfg({ separateSaves: v }) },
    ...(state.saves || []).map((s): Row => ({
      kind: 'info', id: 'save-' + s.id, label: s.name,
      value: !s.supported ? (s.note || 'Shared between profiles') : s.dirs.every((d) => d.state === 'linked') ? 'Per profile ✓' : s.dirs.some((d) => d.state === 'error') ? 'Could not link, see log' : 'Links on next launch',
    })),
    { kind: 'header', label: 'NAS backup & sync' },
    { kind: 'text', id: 'nasPath', label: 'NAS folder', value: cfg.nas.path, placeholder: '\\\\nas\\games\\couchbox  or  Z:\\couchbox', save: (v) => saveCfg({ nas: { ...cfg.nas, path: v.trim() } }) },
    { kind: 'toggle', id: 'nasOn', label: 'Sync saves and playtime to the NAS', value: cfg.nas.enabled, save: (v) => saveCfg({ nas: { ...cfg.nas, enabled: v } }) },
    {
      kind: 'action', id: 'nasSync', label: 'Sync now',
      hint: !cfg.nas.enabled ? 'Off' : state.nas.state === 'syncing' ? 'Syncing…' : state.nas.state === 'offline' ? `Not reachable: ${state.nas.error || ''}` : state.nas.lastSync ? `Last synced ${new Date(state.nas.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Never synced',
      run: async () => { const st = await api.syncNas(); toast(st.state === 'ok' ? `Synced: ${st.pushed} up, ${st.pulled} down` : st.error || 'Sync failed', st.state === 'ok' ? 'info' : 'error'); },
    },
    { kind: 'header', label: 'System' },
    { kind: 'action', id: 'console', label: 'Console center', hint:'Quick Resume, controllers and phone', run:()=>{openConsole();} },
    { kind: 'toggle', id: 'qr', label: 'Quick Resume', value: cfg.quickResume !== false, hint: 'Keep suspended games in memory and continue saved games', save: (v) => saveCfg({ quickResume: v }) },
    { kind: 'action', id: 'qrslots', label: 'Games kept in Quick Resume', hint: `${cfg.quickResumeSlots || 3} (press to change)`, run: () => saveCfg({ quickResumeSlots: ((cfg.quickResumeSlots || 3) % 6) + 1 }) },
    { kind: 'toggle', id: 'login', label: 'Start Couchbox when Windows starts', value: cfg.startOnLogin, save: (v) => saveCfg({ startOnLogin: v }) },
    { kind: 'toggle', id: 'boot', label: 'Boot animation', value: cfg.bootAnimation !== false, save: v => saveCfg({ bootAnimation: v }) },
    { kind: 'toggle', id: 'update', label: 'Automatically download Couchbox updates', value: cfg.autoUpdate !== false, hint: 'Restart when you choose', save: v => saveCfg({ autoUpdate: v }) },
    { kind: 'action', id: 'check', label: update.phase === 'ready' ? 'Restart and install update' : 'Check for updates', hint: updateHint,
      run: async () => setUpdate(await api.updates(update.phase === 'ready' ? 'install' : 'check')) },
    { kind: 'header', label: 'Emulators' },
    ...state.emulators.map((e): Row => ({
      kind: 'text', id: 'emu-' + e.id, label: e.name, value: cfg.emulators[e.id]?.path || '',
      placeholder: e.path ? `Found: ${e.path}` : 'Not found. Enter the full path to the .exe',
      save: (v) => saveCfg({ emulators: { ...cfg.emulators, [e.id]: { ...cfg.emulators[e.id], path: v.trim() || undefined } } }),
    })),
    { kind: 'header', label: 'About' },
    { kind: 'info', id: 'ver', label: 'Version', value: `Couchbox ${state.version}${isPreview ? ' (browser preview)' : ''}` },
  ];

  const focusable = (i: number) => rows[i] && rows[i].kind !== 'header';
  const move = (d: 1 | -1) => {
    let i = focus + d;
    while (i >= 0 && i < rows.length && !focusable(i)) i += d;
    if (i >= 0 && i < rows.length) { sound.move(); setFocus(i); }
  };

  useEffect(() => {
    const el = listRef.current?.children[focus] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [focus]);

  useLayer((a) => {
    const r = rows[focus];
    if (editing) {
      if (a === 'back') { setEditing(null); return; }
      if (a === 'up' || a === 'down') { inputs.current[editing]?.blur(); setEditing(null); move(a === 'down' ? 1 : -1); }
      return;
    }
    if (a === 'back') { sound.back(); onClose(); return; }
    if (r?.kind === 'action' && r.step && (a === 'left' || a === 'right')) { r.step(a === 'left' ? -1 : 1); return; }
    if (a === 'up') move(-1);
    else if (a === 'down') move(1);
    else if (a === 'confirm' || ((a === 'left' || a === 'right') && r.kind === 'toggle')) {
      if (r.kind === 'text') { setEditing(r.id); setTimeout(() => inputs.current[r.id]?.focus(), 0); }
      else if (r.kind === 'toggle') { sound.confirm(); Promise.resolve(r.save(!r.value)).catch(failed); }
      else if (r.kind === 'action') { sound.confirm(); Promise.resolve(r.run()).catch(failed); }
    }
  });

  return (
    <div className="overlay page">
      <h1 className="page-title">Settings</h1>
      {progress && <div className="progress-banner">{progress}</div>}
      <div className="settings-page" ref={listRef}>
        {rows.map((r, i) => {
          if (r.kind === 'header') return <h3 key={'h' + i} className="section">{r.label}</h3>;
          const f = i === focus;
          return (
            <div key={r.id} className={`setting ${f ? 'focused' : ''}`} {...clickable(() => { if (!editing) setFocus(i); })}>
              <span className="setting-label">{r.label}</span>
              {r.kind === 'text' && (
                <input
                  ref={(el) => { inputs.current[r.id] = el; }}
                  className="text-input"
                  type={r.secret && editing !== r.id ? 'password' : 'text'}
                  defaultValue={r.value}
                  placeholder={r.placeholder}
                  onFocus={() => { setFocus(i); setEditing(r.id); }}
                  onBlur={(e) => { if (e.target.value !== r.value) Promise.resolve(r.save(e.target.value)).catch(failed); setEditing(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                />
              )}
              {r.kind === 'toggle' && <span className={`toggle ${r.value ? 'on' : ''}`}><span /></span>}
              {r.kind === 'action' && <span className="setting-value">{r.step ? <Choice>{r.hint}</Choice> : r.hint}</span>}
              {r.kind === 'info' && <span className="setting-value">{r.value}</span>}
            </div>
          );
        })}
      </div>
      <footer className="hints">
        <Hint btn="a" label={rows[focus]?.kind === 'text' ? 'Edit (keyboard)' : 'Select'} />
        <Hint btn="b" label="Back" />
      </footer>
    </div>
  );
}
