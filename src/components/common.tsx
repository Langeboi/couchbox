import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import type { Game, SystemInfo, XPad } from '../lib/types';
import { formatClock } from '../lib/format';
import { send } from '../lib/mouse';
import { type Action, navigation, getDevice, getPads, onDeviceChanged, onPadsChanged, padBrand, type InputDevice, type PadSnapshot } from '../lib/input';

export function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  return <span className="clock">{formatClock(now)}</span>;
}

export function usePads(): PadSnapshot[] {
  const [pads, setPads] = useState(getPads());
  useEffect(() => onPadsChanged(() => setPads([...getPads()])), []);
  return pads;
}

/** What the person is using right now: the keyboard and mouse, or a brand of controller. */
export const useInputDevice = (): InputDevice => useSyncExternalStore(onDeviceChanged, getDevice);

export function Stars({ rating }: { rating?: number | null }) {
  if (rating == null) return <span className="stars muted">No rating</span>;
  const out = rating / 20;
  return (
    <span className="stars" title={`${rating}/100`}>
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = Math.max(0, Math.min(1, out - i));
        return (
          <span key={i} className="star">
            <span className="star-bg">★</span>
            <span className="star-fg" style={{ width: `${fill * 100}%` }}>★</span>
          </span>
        );
      })}
      <span className="stars-num">{rating}</span>
    </span>
  );
}

export function Cover({ game, system, size = 'md' }: { game: Game; system?: SystemInfo; size?: 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  if (game.cover && !broken) {
    return <img className={`cover cover-${size}`} src={game.cover} alt="" onError={() => setBroken(true)} draggable={false} />;
  }
  const color = system?.color || '#444';
  return (
    <div className={`cover cover-${size} cover-gen`} style={{ background: `linear-gradient(165deg, color-mix(in srgb, ${color} 14%, #2a2c31) 0%, #1f2024 70%)`, boxShadow: `inset 0 3px 0 color-mix(in srgb, ${color} 55%, transparent)` }}>
      <span className="cover-sys">{system?.name}</span>
      <span className="cover-title">{game.title}</span>
    </div>
  );
}

export function ControllerGlyph({ brand, size = 28 }: { brand: string; size?: number }) {
  const color = brand === 'playstation' ? '#6f8fdc' : brand === 'xbox' ? '#5fb85f' : brand === 'nintendo' ? '#e05a5a' : '#b8bcc6';
  return (
    <svg width={size} height={size * 0.7} viewBox="0 0 40 28" aria-hidden>
      <path d="M10 3h20c5 0 8 4 9 10l1 7c.5 4-3 7-6 4l-5-5H11l-5 5c-3 3-6.5 0-6-4l1-7C2 7 5 3 10 3z" fill={color} opacity=".9" />
      <circle cx="12" cy="11" r="3" fill="#1b1c20" />
      <circle cx="29" cy="9" r="1.6" fill="#1b1c20" /><circle cx="32" cy="12" r="1.6" fill="#1b1c20" />
      <circle cx="26" cy="12" r="1.6" fill="#1b1c20" /><circle cx="29" cy="15" r="1.6" fill="#1b1c20" />
    </svg>
  );
}

export function Battery({ level, battery }: { level: string; battery: string }) {
  if (battery === 'wired') return <span className="battery wired" title="Wired">⏚</span>;
  if (!['empty', 'low', 'medium', 'full'].includes(level) || battery === 'unknown') return <span className="muted" title="Battery unavailable">?</span>;
  const n = level === 'full' ? 3 : level === 'medium' ? 2 : level === 'low' ? 1 : 0;
  return (
    <span className={`battery lvl-${n}`} title={`Battery ${level}`}>
      <span className="cell" /><span className="cell" /><span className="cell" />
    </span>
  );
}

/** Status-bar controller icons: Gamepad API pads, with XInput battery where available. */
export function PadStatus({ xpads }: { xpads: XPad[] }) {
  const pads = usePads();
  const xi = xpads.filter((p) => p.connected);
  let xIdx = 0;
  return (
    <span className="pad-status">
      {pads.length === 0 && <span className="muted small">No controller</span>}
      {pads.map((p) => {
        const brand = padBrand(p.id);
        const x = brand === 'xbox' ? xi[xIdx++] : undefined;
        return (
          <span key={p.index} className="pad-chip">
            <ControllerGlyph brand={brand} size={24} />
            {x && <Battery level={x.level} battery={x.battery} />}
          </span>
        );
      })}
    </span>
  );
}

type Btn = 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt' | 'view' | 'menu';
const GLYPHS: Partial<Record<InputDevice, Record<Btn, string>>> & { xbox: Record<Btn, string> } = {
  // The keys that do the same in KEYS, lib/input.ts.
  keyboard: { a: 'Enter', b: 'Esc', x: 'O', y: 'Tab', lb: 'Q', rb: 'E', lt: 'PgUp', rt: 'PgDn', view: '/', menu: 'M' },
  playstation: { a: '✕', b: '○', x: '□', y: '△', lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', view: 'Create', menu: 'Options' },
  nintendo: { a: 'B', b: 'A', x: 'Y', y: 'X', lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR', view: '−', menu: '+' },
  xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', view: '⧉', menu: '≡' },
};

const ACTIONS: Record<Btn, Action> = {
  a: 'confirm', b: 'back', x: 'options', y: 'library', lb: 'prevTab', rb: 'nextTab', lt: 'pageUp', rt: 'pageDown', view: 'search', menu: 'menu',
};

// Prompts for things only a controller does keep the last controller's buttons.
let lastPad: InputDevice = 'playstation';
onDeviceChanged(() => { if (getDevice() !== 'keyboard') lastPad = getDevice(); });

/**
 * Button prompt for the device in use. Clicking it does what the button does. `keycap` names another key where a
 * screen has its own, and `padOnly` is for controls the keyboard doesn't have.
 */
export function Hint({ btn, label, keycap, padOnly, press = () => send(ACTIONS[btn]) }: { btn: Btn; label: string; keycap?: string; padOnly?: boolean; press?(): void }) {
  const current = useInputDevice();
  const device = padOnly && current === 'keyboard' ? lastPad : current;
  const swap = useSyncExternalStore(onDeviceChanged,()=>navigation.swap);
  const glyph = swap && device!=='keyboard' ? (btn==='a'?'b':btn==='b'?'a':btn) : btn;
  const g = device === 'keyboard' && keycap || (GLYPHS[device] || GLYPHS.xbox)[glyph];
  return (
    <span className="hint" {...(!padOnly && { 'data-click': '', onClick: press })}>
      <span className={`btn-glyph btn-${btn} ${device === 'keyboard' ? 'keycap' : ''}`}>{g}</span>
      {label}
    </span>
  );
}

/** A value with arrows that step through the choices, inside a clickable row. */
export function Choice({ children }: { children: ReactNode }) {
  return <><i className="arrow" data-dir="left">‹</i>{children}<i className="arrow" data-dir="right">›</i></>;
}

export function NavIcon({ id }: { id: string }) {
  const p = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (id === 'perf') return <svg {...p}><path d="M4 18a9 9 0 1 1 16 0M12 14l4-5"/><circle cx="12" cy="14" r="1.2" fill="currentColor"/></svg>;
  if (id === 'mouse') return <svg {...p}><path d="M5 3l15 10-7 1-3 7z"/></svg>;
  if (id === 'back') return <svg {...p}><path d="M10 5 3 12l7 7M3 12h12q6 0 6 6" /></svg>;
  if (id === 'volume' || id === 'muted') return <svg {...p}><path d="M3 9h4l5-5v16l-5-5H3z" /><path d={id === 'muted' ? 'M16 9l6 6m0-6-6 6' : 'M16 8q4 4 0 8m3-11q7 7 0 14'} /></svg>;
  if (id === 'output') return <svg {...p}><path d="M3 14v-2a9 9 0 1 1 18 0v2" /><rect x="3" y="12" width="5" height="9" rx="2"/><rect x="16" y="12" width="5" height="9" rx="2"/></svg>;
  if (id === 'home') return <svg {...p}><path d="M2 11 12 3l10 8v10h-7v-7H9v7H2Z"/></svg>;
  if (id === 'close') return <svg {...p}><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg>;
  if (id === 'guide') return <svg {...p}><path d="M3 7h6m4 0h8M3 17h10m4 0h4" /><circle cx="11" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></svg>;
  if (id === 'downloads') return <svg {...p}><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></svg>;
  if (id === 'search') return <svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>;
  if (id === 'controllers') return <svg {...p}><path d="M6 8h12a4 4 0 0 1 4 4v1.5a3 3 0 0 1-5.4 1.8L15 13H9l-1.6 2.3A3 3 0 0 1 2 13.5V12a4 4 0 0 1 4-4z" /><path d="M7 11v3M5.5 12.5h3" /><circle cx="16.5" cy="11.5" r=".6" fill="currentColor" /><circle cx="18" cy="13" r=".6" fill="currentColor" /></svg>;
  if (id === 'settings') return <svg {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>;
  return <svg {...p}><path d="M12 3v8" /><path d="M6.3 6.8a8 8 0 1 0 11.4 0" /></svg>;
}
