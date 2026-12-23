import { useEffect, useRef, useState } from 'react';
import { useLayer } from '../lib/useLayer';
import { clickable } from '../lib/mouse';
import { sound } from '../lib/sound';
import { Hint, useInputDevice } from './common';

const ROWS = [
  '1234567890'.split(''),
  'qwertyuiop'.split(''),
  "asdfghjkl'".split(''),
  'zxcvbnm-:&'.split(''),
  ['space', 'del', 'clear', 'done'],
];
const WIDE: Record<string, string> = { space: 'Space', del: '⌫', clear: 'Clear', done: 'Done' };

interface Props {
  value: string;
  onChange(v: string): void;
  onClose(): void;
  resultCount?: number;
  placeholder?: string;
  doneLabel?: string;
  flags?: boolean;
  onCancel?(): void;
}

/** Controller-friendly on-screen keyboard. A physical keyboard types straight into it too. */
export function Keyboard({ value, onChange, onClose, resultCount, placeholder = 'Search by title, system, genre…', doneLabel = 'Done', flags, onCancel }: Props) {
  const [upper, shift] = useState(false);
  const keys = flags ? [ROWS[0], ROWS[1], 'asdfghjkl='.split(''), 'zxcvbnm-_+'.split(''),
    ['space', 'del', 'clear', 'done']] : ROWS;
  const [r, setR] = useState(1);
  const [c, setC] = useState(0);
  // After typing on a physical keyboard, Enter finishes instead of pressing the highlighted key.
  const physical = useInputDevice() === 'keyboard';
  const [typed, setTyped] = useState(physical && value !== '');
  const val = useRef(value);
  val.current = value;

  useEffect(()=>{
    if (resultCount === undefined) return;
    const search=(e:Event)=>onChange((e as CustomEvent<string>).detail);
    window.addEventListener('remote-search',search);
    return ()=>window.removeEventListener('remote-search',search);
  },[onChange,resultCount]);

  const type = (k: string) => {
    if (k === 'space') onChange(val.current + ' ');
    else if (k === 'del') onChange(val.current.slice(0, -1));
    else if (k === 'clear') onChange('');
    else if (k === 'done') onClose();
    else onChange(val.current + (flags && upper ? k.toUpperCase() : k));
  };

  // Physical keyboard: printable keys and Backspace go to the search box.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key.startsWith('Arrow')) { setTyped(false); return; }
      if (e.key.length === 1 && e.key !== ' ') { onChange(val.current + (flags ? e.key : e.key.toLowerCase())); }
      else if (e.key === 'Backspace') { onChange(val.current.slice(0, -1)); }
      else if (e.key === ' ' ) { onChange(val.current + ' '); }
      else if (e.key === 'Enter' && typed) { if (!e.repeat) { sound.confirm(); onClose(); } }
      else return;
      if (e.key !== 'Enter') setTyped(true);
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onChange, onClose, flags, typed]);

  useLayer((a) => {
    const row = keys[r];
    if (a === 'up' && r > 0) { sound.move(); const nr = r - 1; setR(nr); setC(Math.min(c * (r === 4 ? 2.5 : 1), keys[nr].length - 1) | 0); }
    else if (a === 'down' && r < ROWS.length - 1) { sound.move(); const nr = r + 1; setR(nr); setC(nr === 4 ? Math.min(3, Math.floor(c / 2.5)) : c); }
    else if (a === 'left') { sound.move(); setC((c - 1 + row.length) % row.length); }
    else if (a === 'right') { sound.move(); setC((c + 1) % row.length); }
    else if (a === 'confirm') { sound.move(); type(row[c]); }
    else if (a === 'options') { sound.move(); type('del'); }
    else if (flags && a === 'library') shift(!upper);
    else if (flags && a === 'pageDown') type('.');
    else if (a === 'back' && onCancel) onCancel();
    else if (a === 'back') { sound.back(); if (val.current) onChange(val.current.slice(0, -1)); else onClose(); }
    else if (a === 'menu') { sound.confirm(); onClose(); }
    else if (a === 'prevTab' || a === 'nextTab') { /* ignore */ }
  });

  return <>
    {/* Keeps clicks off the screen behind. While searching, a click there shows the results. */}
    <div className="osk-shade" onClick={resultCount !== undefined ? onClose : undefined} />
    <div className="osk">
      <div className="osk-field">
        {resultCount !== undefined && <span className="osk-icon">⌕</span>}
        <span className="osk-value">{value || <span className="muted">{placeholder}</span>}<span className="caret" /></span>
        <span className="osk-count">{value && resultCount !== undefined ? `${resultCount} ${resultCount === 1 ? 'game' : 'games'}` : ''}</span>
      </div>
      <div className="osk-keys">
        {keys.map((row, ri) => (
          <div key={ri} className={`osk-row ${ri === 4 ? 'osk-row-wide' : ''}`}>
            {row.map((k, ci) => (
              <span key={k} {...clickable(() => { setR(ri); setC(ci); })} className={`osk-key ${ri === r && ci === c ? 'focused' : ''} ${k === 'done' ? 'osk-done' : ''}`}>{k === 'done' ? doneLabel : WIDE[k] || (flags && !upper ? k : k.toUpperCase())}</span>
            ))}
          </div>
        ))}
      </div>
      <div className="hints inline">
        <Hint btn="a" label={physical && typed ? doneLabel : 'Type'} press={physical && typed ? onClose : undefined} /><Hint btn="x" keycap="⌫" label="Delete" />
        {flags && !physical && <><Hint btn="y" label="Shift" /><Hint btn="rt" label="Dot" /></>}
        <Hint btn="b" label={onCancel ? 'Cancel' : 'Back'} />{!physical && <Hint btn="menu" label={doneLabel} />}
      </div>
    </div>
  </>;
}
