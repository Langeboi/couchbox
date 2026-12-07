import { useEffect, useRef, useState } from 'react';
import { useLayer } from '../lib/useLayer';
import { sound } from '../lib/sound';
import { Hint } from './common';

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
}

/** Controller-friendly on-screen keyboard. A physical keyboard types straight into it too. */
export function Keyboard({ value, onChange, onClose, resultCount, placeholder = 'Search by title, system, genre…', doneLabel = 'Done' }: Props) {
  const [r, setR] = useState(1);
  const [c, setC] = useState(0);
  const val = useRef(value);
  val.current = value;

  const type = (k: string) => {
    if (k === 'space') onChange(val.current + ' ');
    else if (k === 'del') onChange(val.current.slice(0, -1));
    else if (k === 'clear') onChange('');
    else if (k === 'done') onClose();
    else onChange(val.current + k);
  };

  // Physical keyboard: printable keys and Backspace go to the search box.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key.length === 1 && e.key !== ' ') { onChange(val.current + e.key.toLowerCase()); }
      else if (e.key === 'Backspace') { onChange(val.current.slice(0, -1)); }
      else if (e.key === ' ' ) { onChange(val.current + ' '); }
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onChange]);

  useLayer((a) => {
    const row = ROWS[r];
    if (a === 'up' && r > 0) { sound.move(); const nr = r - 1; setR(nr); setC(Math.min(c * (r === 4 ? 2.5 : 1), ROWS[nr].length - 1) | 0); }
    else if (a === 'down' && r < ROWS.length - 1) { sound.move(); const nr = r + 1; setR(nr); setC(nr === 4 ? Math.min(3, Math.floor(c / 2.5)) : c); }
    else if (a === 'left') { sound.move(); setC((c - 1 + row.length) % row.length); }
    else if (a === 'right') { sound.move(); setC((c + 1) % row.length); }
    else if (a === 'confirm') { sound.move(); type(row[c]); }
    else if (a === 'options') { sound.move(); type('del'); }
    else if (a === 'back') { sound.back(); if (val.current) onChange(val.current.slice(0, -1)); else onClose(); }
    else if (a === 'menu') { sound.confirm(); onClose(); }
    else if (a === 'prevTab' || a === 'nextTab') { /* ignore */ }
  });

  return (
    <div className="osk">
      <div className="osk-field">
        {resultCount !== undefined && <span className="osk-icon">⌕</span>}
        <span className="osk-value">{value || <span className="muted">{placeholder}</span>}<span className="caret" /></span>
        <span className="osk-count">{value && resultCount !== undefined ? `${resultCount} ${resultCount === 1 ? 'game' : 'games'}` : ''}</span>
      </div>
      <div className="osk-keys">
        {ROWS.map((row, ri) => (
          <div key={ri} className={`osk-row ${ri === 4 ? 'osk-row-wide' : ''}`}>
            {row.map((k, ci) => (
              <span key={k} className={`osk-key ${ri === r && ci === c ? 'focused' : ''} ${k === 'done' ? 'osk-done' : ''}`}>{k === 'done' ? doneLabel : WIDE[k] || k.toUpperCase()}</span>
            ))}
          </div>
        ))}
      </div>
      <div className="hints inline">
        <Hint btn="a" label="Type" /><Hint btn="x" label="Delete" /><Hint btn="b" label="Back" /><Hint btn="menu" label="Done" />
      </div>
    </div>
  );
}
