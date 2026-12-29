import { Wave } from '../components/Wave';
import { useState } from 'react';
import type { AppState } from '../lib/types';
import { useLayer } from '../lib/useLayer';
import { clickable, closeOutside } from '../lib/mouse';
import { sound } from '../lib/sound';
import { api } from '../lib/api';
import { Hint } from '../components/common';
import { Avatar } from '../components/Avatar';
import { Keyboard } from '../components/Keyboard';
import { formatPlaytime } from '../lib/format';

interface Props {
  state: AppState;
  onState(s: AppState): void;
  onClose(): void;
  toast(text: string, kind?: string): void;
  startup?: boolean;
}

type Mode = { kind: 'pick' } | { kind: 'name'; id: string | null; value: string } | { kind: 'confirm-remove'; id: string } | { kind: 'confirm-close'; id: string; count: number };

/** "Who's playing?": pick, add, rename and remove profiles. */
export function Profiles({ state, onState, onClose, toast, startup }: Props) {
  const list = state.profiles;
  const [i, setI] = useState(Math.max(0, list.findIndex((p) => p.id === state.activeProfile)));
  const [mode, setMode] = useState<Mode>({ kind: 'pick' });
  const [busy, setBusy] = useState(false);
  const cards = list.length + 1; // + "Add profile"

  const doSwitch = async (id: string, closeGames = false) => {
    setBusy(true);
    const r = await api.switchProfile(id, closeGames).catch((e) => { toast(String(e?.message || e), 'error'); return null; });
    setBusy(false);
    if (!r) return;
    if (!r.ok && r.needsClose) { setMode({ kind: 'confirm-close', id, count: r.needsClose }); return; }
    if (r.state) onState(r.state);
    const p = list.find((x) => x.id === id);
    toast(`Welcome, ${p?.name}`);
    onClose();
  };

  useLayer((a) => {
    if (mode.kind !== 'pick' || busy) {
      if (mode.kind === 'confirm-remove' || mode.kind === 'confirm-close') {
        if (a === 'back') { sound.back(); setMode({ kind: 'pick' }); }
        else if (a === 'confirm') {
          sound.confirm();
          if (mode.kind === 'confirm-close') { setMode({ kind: 'pick' }); doSwitch(mode.id, true); }
          else api.removeProfile(mode.id).then((s) => { onState(s); setMode({ kind: 'pick' }); setI(0); }).catch((e) => { toast(String(e.message || e), 'error'); setMode({ kind: 'pick' }); });
        }
      }
      return;
    }
    if (a === 'back' && !startup) { sound.back(); onClose(); }
    else if (a === 'left' && i > 0) { sound.move(); setI(i - 1); }
    else if (a === 'right' && i < cards - 1) { sound.move(); setI(i + 1); }
    else if (a === 'confirm') {
      sound.confirm();
      if (i === list.length) setMode({ kind: 'name', id: null, value: '' });
      else doSwitch(list[i].id);
    } else if (a === 'options' && i < list.length) { sound.confirm(); setMode({ kind: 'name', id: list[i].id, value: list[i].name }); }
    else if (a === 'library' && i < list.length) {
      if (list[i].id === state.activeProfile) toast('Switch to another profile before removing this one.', 'error');
      else if (list.length <= 1) toast('You need at least one profile.', 'error');
      else { sound.confirm(); setMode({ kind: 'confirm-remove', id: list[i].id }); }
    }
  }, true);

  const saveName = async () => {
    if (mode.kind !== 'name') return;
    const name = mode.value.trim();
    if (!name) { setMode({ kind: 'pick' }); return; }
    if (mode.id) onState(await api.updateProfile(mode.id, { name }));
    else { const r = await api.createProfile(name); onState(r.state); setI(r.state.profiles.length - 1); toast(`Added ${name}. Their saves start fresh.`); }
    setMode({ kind: 'pick' });
  };

  const playtimeOf = (id: string) => (id === state.activeProfile ? state.games.reduce((t, g) => t + g.playtime.seconds, 0) : null);
  const target = mode.kind === 'confirm-remove' || mode.kind === 'confirm-close' ? list.find((p) => p.id === mode.id) : undefined;

  return (
    <div className="overlay profiles">
      <Wave />
      <h1 className="profiles-title">{startup ? 'Who’s playing?' : 'Profiles'}</h1>
      <div className="profile-row">
        {list.map((p, n) => {
          const pt = playtimeOf(p.id);
          return (
            <div key={p.id} {...clickable(() => setI(n))} className={`profile-card ${n === i ? 'focused' : ''} ${p.id === state.activeProfile ? 'active' : ''}`}>
              <Avatar profile={p} size={8} />
              <div className="profile-name">{p.name}</div>
              <div className="muted small">{p.id === state.activeProfile ? (pt ? `Playing now · ${formatPlaytime(pt)} total` : 'Playing now') : ' '}</div>
            </div>
          );
        })}
        <div {...clickable(() => setI(list.length))} className={`profile-card add ${i === list.length ? 'focused' : ''}`}>
          <span className="avatar add-avatar">+</span>
          <div className="profile-name">Add profile</div>
          <div className="muted small">Own saves and playtime</div>
        </div>
      </div>
      {state.config.nas.enabled && (
        <p className="muted small nas-note">Saves sync to {state.config.nas.path} {state.nas.lastSync ? `· last synced ${new Date(state.nas.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
      )}
      <footer className="hints">
        <Hint btn="a" label={i === list.length ? 'Add' : 'Switch'} />
        {i < list.length && <Hint btn="x" label="Rename" />}
        {i < list.length && <Hint btn="y" label="Remove" />}
        {!startup && <Hint btn="b" label="Back" />}
      </footer>

      {mode.kind === 'name' && (
        <Keyboard value={mode.value} placeholder="Profile name" doneLabel="Save" onChange={(v) => setMode({ ...mode, value: v.slice(0, 24) })} onClose={saveName} />
      )}
      {target && (
        <div className="overlay modal-wrap" {...closeOutside}>
          <div className="modal">
            <h2>{mode.kind === 'confirm-remove' ? `Remove ${target.name}?` : `Switch to ${target.name}?`}</h2>
            <p className="muted">
              {mode.kind === 'confirm-remove'
                ? 'The profile disappears from this list. Its saves and playtime are kept in the profiles/_deleted folder.'
                : `${(mode as { count: number }).count} suspended ${(mode as { count: number }).count === 1 ? 'game' : 'games'} will be closed first, saving where the emulator supports it.`}
            </p>
            <div className="hints inline"><Hint btn="a" label={mode.kind === 'confirm-remove' ? 'Remove' : 'Close games and switch'} /><Hint btn="b" label="Cancel" /></div>
          </div>
        </div>
      )}
    </div>
  );
}
