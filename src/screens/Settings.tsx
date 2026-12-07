import { useEffect, useRef, useState } from 'react';
import type { AppState, Config } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { sound } from '../lib/sound';
import { api, isPreview } from '../lib/api';
import { Hint } from '../components/common';

interface Props {
  state: AppState;
  onState(s: AppState): void;
  onClose(): void;
  toast(text: string, kind?: string): void;
}

type Row =
  | { kind: 'header'; label: string }
  | { kind: 'text'; id: string; label: string; value: string; secret?: boolean; placeholder?: string; save(v: string): Promise<void> | void }
  | { kind: 'toggle'; id: string; label: string; value: boolean; hint?: string; save(v: boolean): void }
  | { kind: 'action'; id: string; label: string; hint?: string; run(): Promise<void> | void }
  | { kind: 'info'; id: string; label: string; value: string; ok?: boolean };

export function Settings({ state, onState, onClose, toast }: Props) {
  const [focus, setFocus] = useState(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const cfg = state.config;

  const saveCfg = async (patch: Partial<Config>) => onState(await api.saveConfig(patch));

  useEffect(() => api.onMetaProgress((p) => setProgress(`Fetching game info ${p.done}/${p.total}: ${p.game.title}`)), []);

  const rows: Row[] = [
    { kind: 'header', label: 'Library' },
    { kind: 'text', id: 'romRoot', label: 'Games folder', value: cfg.romRoot, save: (v) => saveCfg({ romRoot: v }) },
    { kind: 'text', id: 'emulatorRoot', label: 'Emulators folder', value: cfg.emulatorRoot, save: (v) => saveCfg({ emulatorRoot: v }) },
    {
      kind: 'action', id: 'rescan', label: 'Rescan games', hint: `${state.games.length} games found`,
      run: async () => { const s = await api.rescan(); onState(s); toast(`Found ${s.games.length} games`); },
    },
    { kind: 'header', label: 'Game info (IGDB)' },
    { kind: 'text', id: 'igdbId', label: 'Twitch client ID', value: cfg.igdb.clientId, placeholder: 'From dev.twitch.tv/console', save: (v) => saveCfg({ igdb: { ...cfg.igdb, clientId: v.trim() } }) },
    { kind: 'text', id: 'igdbSecret', label: 'Twitch client secret', value: cfg.igdb.clientSecret, secret: true, save: (v) => saveCfg({ igdb: { ...cfg.igdb, clientSecret: v.trim() } }) },
    {
      kind: 'action', id: 'fetch', label: 'Download missing game info', hint: 'Descriptions, ratings, covers and artwork',
      run: async () => {
        setProgress('Starting…');
        const r = await api.fetchAllMetadata(false);
        setProgress(null);
        if (r.ok) { onState(await api.state()); toast(`Updated ${r.count} games`); } else toast(r.error || 'Failed', 'error');
      },
    },
    { kind: 'header', label: 'System' },
    { kind: 'toggle', id: 'qr', label: 'Quick Resume', value: cfg.quickResume !== false, hint: 'Keep suspended games in memory and continue saved games', save: (v) => saveCfg({ quickResume: v }) },
    { kind: 'action', id: 'qrslots', label: 'Games kept in Quick Resume', hint: `${cfg.quickResumeSlots || 3} (press to change)`, run: () => saveCfg({ quickResumeSlots: ((cfg.quickResumeSlots || 3) % 6) + 1 }) },
    { kind: 'toggle', id: 'login', label: 'Start Couchbox when Windows starts', value: cfg.startOnLogin, save: (v) => saveCfg({ startOnLogin: v }) },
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
    if (a === 'up') move(-1);
    else if (a === 'down') move(1);
    else if (a === 'confirm' || ((a === 'left' || a === 'right') && r.kind === 'toggle')) {
      if (r.kind === 'text') { setEditing(r.id); setTimeout(() => inputs.current[r.id]?.focus(), 0); }
      else if (r.kind === 'toggle') { sound.confirm(); r.save(!r.value); }
      else if (r.kind === 'action') { sound.confirm(); Promise.resolve(r.run()).catch((e) => toast(String(e?.message || e), 'error')); }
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
            <div key={r.id} className={`setting ${f ? 'focused' : ''}`} onClick={() => setFocus(i)}>
              <span className="setting-label">{r.label}</span>
              {r.kind === 'text' && (
                <input
                  ref={(el) => { inputs.current[r.id] = el; }}
                  className="text-input"
                  type={r.secret && editing !== r.id ? 'password' : 'text'}
                  defaultValue={r.value}
                  placeholder={r.placeholder}
                  onFocus={() => { setFocus(i); setEditing(r.id); }}
                  onBlur={(e) => { if (e.target.value !== r.value) r.save(e.target.value); setEditing(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                />
              )}
              {r.kind === 'toggle' && <span className={`toggle ${r.value ? 'on' : ''}`}><span /></span>}
              {r.kind === 'action' && <span className="setting-value">{r.hint}</span>}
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
