// Unified controller + keyboard input.
// Gamepads are polled with the browser Gamepad API (standard mapping), which
// covers Xbox, DualShock/DualSense, Switch Pro and most generic pads.

export type Action = 'sessions' | 'up' | 'down' | 'left' | 'right' | 'confirm' | 'back' | 'menu' | 'options' | 'prevTab' | 'nextTab' | 'library' | 'search' | 'pageUp' | 'pageDown';

type Handler = (a: Action) => boolean | void;

const layers: { id: number; handler: Handler }[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

/** Push an input layer. The newest layer receives input first. Returns a remover. */
export function pushLayer(handler: Handler): () => void {
  const id = nextId++;
  layers.push({ id, handler });
  return () => {
    const i = layers.findIndex((l) => l.id === id);
    if (i >= 0) layers.splice(i, 1);
  };
}

/** Send an action to the newest layer that takes it. */
export function dispatch(a: Action) {
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i].handler(a) !== false) return;
  }
}

// ---------- input in use ----------
// Button prompts follow whatever was touched last: a controller, or the
// keyboard and mouse. Only new presses and real movement count, so a held
// button, a drifting stick or a bumped table cannot make them flicker.
export type InputDevice = 'keyboard' | PadBrand;
let device: InputDevice = 'playstation';
const deviceListeners = new Set<() => void>();
export const getDevice = () => device;
export function onDeviceChanged(cb: () => void) { deviceListeners.add(cb); return () => { deviceListeners.delete(cb); }; }

function setDevice(d: InputDevice) {
  document.documentElement.dataset.input = d === 'keyboard' ? 'keyboard' : 'pad';
  if (d === device) return;
  device = d;
  deviceListeners.forEach((l) => l());
}
setDevice(device);

// Capture, because the on-screen keyboard stops the keys it uses.
// Not Alt: Couchbox taps it itself to bring its window to the front (win/window.rs).
window.addEventListener('keydown', (e) => { if (!e.repeat && e.key !== 'Alt') setDevice('keyboard'); }, true);
window.addEventListener('mousedown', () => setDevice('keyboard'), true);
window.addEventListener('wheel', () => setDevice('keyboard'), { capture: true, passive: true });

const MOUSE_TRAVEL = 8; // pixels in one go
let mouseFrom: { x: number; y: number; last: number } | null = null;
window.addEventListener('mousemove', (e) => {
  // Browsers also send this when the page changes under a resting pointer.
  if (!document.hasFocus()) return;
  if (!mouseFrom || e.timeStamp - mouseFrom.last > 200) mouseFrom = { x: e.screenX, y: e.screenY, last: e.timeStamp };
  mouseFrom.last = e.timeStamp;
  if (Math.hypot(e.screenX - mouseFrom.x, e.screenY - mouseFrom.y) >= MOUSE_TRAVEL) setDevice('keyboard');
}, true);

// ---------- keyboard ----------
const KEYS: Record<string, Action> = {
  F8: 'sessions', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'confirm', ' ': 'confirm', Escape: 'back', Backspace: 'back',
  m: 'menu', o: 'options', q: 'prevTab', e: 'nextTab', PageUp: 'pageUp', PageDown: 'pageDown',
  Tab: 'library', '/': 'search', y: 'library',
};

window.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement;
  const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
  if (typing && ev.key !== 'Escape' && ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
  const a = KEYS[ev.key];
  if (!a) return;
  ev.preventDefault();
  if (typing && ev.key === 'Escape') t.blur();
  dispatch(a);
});

// ---------- gamepads ----------
const BUTTONS: [number, Action][] = [
  [11,'sessions'], [0, 'confirm'], [1, 'back'], [2, 'options'], [3, 'library'], [9, 'menu'], [8, 'search'],
  [4, 'prevTab'], [5, 'nextTab'], [6, 'pageUp'], [7, 'pageDown'], [12, 'up'], [13, 'down'], [14, 'left'], [15, 'right'],
];
const REPEAT_DELAY = 380;
const REPEAT_RATE = 110;
const held = new Map<string, number>(); // key -> next fire time

export interface PadSnapshot { index: number; id: string; buttons: boolean[]; axes: number[]; timestamp: number }
let snapshot: PadSnapshot[] = [];
export const getPads = () => snapshot;
export function onPadsChanged(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }

function press(key: string, a: Action, down: boolean, now: number, repeat: boolean, brand: PadBrand) {
  if (!down) { held.delete(key); return; }
  if (returning) { held.set(key, Infinity); setDevice(brand); return; }
  const next = held.get(key);
  if (next === undefined) { held.set(key, now + REPEAT_DELAY); setDevice(brand); dispatch(a); }
  else if (repeat && now >= next) { held.set(key, now + REPEAT_RATE); setDevice(brand); dispatch(a); }
}

// Ignore buttons still held from the game (especially Back + Start) when
// Couchbox regains focus. Require a release before treating them as UI input.
let returning = false;
window.addEventListener('blur', () => { returning = true; });
let lastSig = '';
export const navigation = { threshold: .55, swap: false, leader: -1 };
export function setSwap(value:boolean){
  if(navigation.swap===value)return;
  navigation.swap=value;
  returning=true;
  deviceListeners.forEach(cb=>cb());
}
function poll() {
  const now = performance.now();
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const snap: PadSnapshot[] = [];
  for (const p of pads) {
    if (!p) continue;
    snap.push({ index: p.index, id: p.id, buttons: p.buttons.map((b) => b.pressed), axes: [...p.axes], timestamp: p.timestamp });
    if (!document.hasFocus() || (navigation.leader !== p.index && pads[navigation.leader]?.connected)) continue;
    const brand = padBrand(p.id);
    // Buttons and sticks without an action of their own count as use too.
    const was = snapshot.find((s) => s.index === p.index);
    if (p.buttons.some((b, i) => b.pressed && !was?.buttons[i])
      || (was && p.axes.some((v, i) => Math.abs(v) > navigation.threshold && Math.abs(was.axes[i]) <= navigation.threshold))) setDevice(brand);
    for (const [b, a] of BUTTONS) {
      const dir = a === 'up' || a === 'down' || a === 'left' || a === 'right' || a === 'pageUp' || a === 'pageDown';
      press(`${p.index}:b${b}`, a, !!p.buttons[navigation.swap && b < 2 ? 1-b : b]?.pressed, now, dir, brand);
    }
    const [x = 0, y = 0] = p.axes;
    press(`${p.index}:sl`, 'left', x < -navigation.threshold, now, true, brand);
    press(`${p.index}:sr`, 'right', x > navigation.threshold, now, true, brand);
    press(`${p.index}:su`, 'up', y < -navigation.threshold, now, true, brand);
    press(`${p.index}:sd`, 'down', y > navigation.threshold, now, true, brand);
  }
  if (document.hasFocus()) returning = false;
  snapshot = snap;
  const sig = snap.map((s) => s.index + s.id + s.buttons.join() + s.axes.map((v) => v.toFixed(1)).join()).join('|');
  if (sig !== lastSig) { lastSig = sig; listeners.forEach((l) => l()); }
  requestAnimationFrame(poll);
}
requestAnimationFrame(poll);
window.addEventListener('gamepadconnected', () => listeners.forEach((l) => l()));
window.addEventListener('gamepaddisconnected', () => listeners.forEach((l) => l()));

export type PadBrand = 'playstation' | 'xbox' | 'nintendo' | 'generic';
export function padBrand(id: string): PadBrand {
  const s = id.toLowerCase();
  // Vendor ids first: Xbox pads also call themselves "Wireless Controller".
  if (s.includes('054c')) return 'playstation';
  if (s.includes('045e')) return 'xbox';
  if (s.includes('057e')) return 'nintendo';
  if (s.includes('xbox') || s.includes('xinput')) return 'xbox';
  if (/dualsense|dualshock|wireless controller/.test(s)) return 'playstation';
  if (/pro controller|joy-con/.test(s)) return 'nintendo';
  return 'generic';
}

export function padName(id: string): string {
  const brand = padBrand(id);
  const s = id.toLowerCase();
  if (brand === 'playstation') return s.includes('0ce6') || s.includes('dualsense') ? 'DualSense' : s.includes('0df2') ? 'DualSense Edge' : 'DualShock 4';
  if (brand === 'xbox') return s.includes('0b12') || s.includes('0b13') ? 'Xbox Series Controller' : 'Xbox Controller';
  if (brand === 'nintendo') return 'Switch Pro Controller';
  return id.replace(/\(.*?\)/g, '').trim() || 'Controller';
}
