import { useState } from 'react';
import { Choice, Hint } from '../components/common';
import { ITEMS, STYLES } from '../components/PerfOverlay';
import { api } from '../lib/api';
import { clickable, closeOutside } from '../lib/mouse';
import { sound } from '../lib/sound';
import type { OverlaySettings, Reading } from '../lib/types';
import { useLayer } from '../lib/useLayer';

const POSITIONS = [
  { id: 'topLeft', name: 'Top left' }, { id: 'topRight', name: 'Top right' },
  { id: 'bottomRight', name: 'Bottom right' }, { id: 'bottomLeft', name: 'Bottom left' },
] as const;
const SIZES = [{ id: 'small', name: 'Small' }, { id: 'medium', name: 'Medium' }, { id: 'large', name: 'Large' }] as const;

export function step<T extends string>(list: readonly { id: T }[], id: T, d: number): T {
  return list[(list.findIndex(x => x.id === id) + d + list.length) % list.length].id;
}

interface Props { settings: OverlaySettings; reading: Reading | null; save(patch: Partial<OverlaySettings>): void; onClose(): void }

export function OverlaySetup({ settings: s, reading, save, onClose }: Props) {
  const [focus, setFocus] = useState(0);
  const [note, setNote] = useState('');
  const name = <T extends string>(list: readonly { id: T; name: string }[], id: T) => list.find(x => x.id === id)?.name;
  const allow = () => api.allowFrameTiming()
    .then(ok => setNote(ok ? '' : 'Windows was not given permission. FPS stays off.'))
    .catch(() => setNote('Could not ask Windows for permission. Please try again.'));
  const rows = [
    { label: 'Style', value: name(STYLES, s.style), run: (d: number) => save({ style: step(STYLES, s.style, d) }) },
    { label: 'Position', value: name(POSITIONS, s.position), run: (d: number) => save({ position: step(POSITIONS, s.position, d) }) },
    { label: 'Size', value: name(SIZES, s.size), run: (d: number) => save({ size: step(SIZES, s.size, d) }) },
    ...(reading?.timing === 'needsPermission' ? [{ label: 'Allow FPS reading', value: '', run: (_d: number) => { allow(); } }] : []),
  ];
  const items = s.style === 'bar' ? ITEMS : [];
  const total = rows.length + items.length;
  const at = Math.min(focus, total - 1);
  const toggle = (i: number) => {
    const { id } = items[i];
    const show = s.show.includes(id) ? s.show.filter(x => x !== id) : [...s.show, id];
    if (show.length) save({ show });
  };
  useLayer(a => {
    const item = at - rows.length;
    if (a === 'back' || a === 'menu') { sound.back(); onClose(); return; }
    if (a === 'confirm') { sound.confirm(); if (item < 0) rows[at].run(1); else toggle(item); return; }
    let to = at;
    if (item < 0) {
      if (a === 'left' || a === 'right') { sound.confirm(); rows[at].run(a === 'left' ? -1 : 1); return; }
      to = a === 'up' ? at - 1 : a === 'down' ? at + 1 : at;
    } else {
      // The switches sit in two columns.
      if (a === 'left' && item % 2) to = at - 1;
      if (a === 'right' && item % 2 === 0) to = at + 1;
      if (a === 'up') to = item < 2 ? rows.length - 1 : at - 2;
      if (a === 'down') to = at + 2;
    }
    if (to !== at && to >= 0 && to < total) { sound.move(); setFocus(to); }
  });
  const help = note || {
    needsPermission: 'Windows asks once before Couchbox may read FPS. You need a mouse or keyboard to answer.',
    signOut: 'Sign out of Windows and back in to finish turning on FPS.',
    failed: 'Windows could not measure FPS. The other readings still work.',
    ready: '',
  }[reading?.timing ?? 'ready'];
  return <div className="side-panel-wrap smart-launch perf-setup" {...closeOutside}>
    <aside className="side-panel">
      <h2>Performance overlay</h2>
      <div className="launch-title">Changes show on screen as you make them.</div>
      {rows.map((r, i) => <div key={r.label} {...clickable(() => setFocus(i))} className={'setting' + (i === at ? ' focused' : '')}>
        <span>{r.label}</span>{r.value && <span className="launch-choice"><Choice>{r.value}</Choice></span>}
      </div>)}
      {items.length > 0 && <h3>Show</h3>}
      <div className="perf-items">{items.map((item, i) => {
        const on = s.show.includes(item.id);
        return <div key={item.id} {...clickable(() => setFocus(i + rows.length))} className={'setting' + (i + rows.length === at ? ' focused' : '') + (on ? '' : ' off')}>
          <span>{item.name}</span><span>{on ? 'On' : 'Off'}</span>
        </div>;
      })}</div>
      {help && <p className="launch-help">{help}</p>}
      <footer className="hints"><Hint btn="a" label="Change" /><Hint btn="b" label="Back" /></footer>
    </aside>
  </div>;
}
