const test = require('node:test');
const assert = require('node:assert/strict');
const { selectedDisplay, displayState, outputTarget, modeFor, positionWindow } = require('../electron/displays.cjs');

const monitor = { id: 21, label: 'Monitor', scaleFactor: 1.25, displayFrequency: 144,
  bounds: { x: 0, y: 0, width: 2048, height: 1152 } };
const tv = { id: 12, label: 'TV', scaleFactor: 1.5, displayFrequency: 60,
  bounds: { x: -2560, y: 0, width: 2560, height: 1440 } };
const screen = {
  getAllDisplays: () => [monitor, tv],
  getPrimaryDisplay: () => monitor,
  dipToScreenPoint: ({ x, y }) => {
    const scale = x < 0 ? tv.scaleFactor : monitor.scaleFactor;
    return { x: x * scale, y: y * scale };
  },
};

test('report physical resolution for a 125% PC display and 150% TV', () => {
  assert.deepEqual(displayState(screen, tv.id), {
    activeDisplay: tv.id,
    displays: [
      { id: 21, primary: true, name: 'Monitor', width: 2560, height: 1440, hz: 144 },
      { id: 12, primary: false, name: 'TV', width: 3840, height: 2160, hz: 60 },
    ],
  });
});
test('prefer the saved TV, fall back during disconnect and return after reconnect', () => {
  const unplugged = { ...screen, getAllDisplays: () => [monitor] };
  assert.equal(selectedDisplay(screen, null), monitor);
  assert.equal(selectedDisplay(unplugged, tv.id), monitor);
  assert.equal(selectedDisplay(screen, tv.id), tv);
});
test('send a physical point on the requested device, including negative desktop origins', () => {
  assert.deepEqual(outputTarget(screen, tv.id), { id: 12, primary: false, point: 'at:-1920,1080' });
  assert.equal(outputTarget(screen, null).point, 'at:1280,720');
});
test('restore fullscreen using logical bounds only once after a move', () => {
  let bounds = monitor.bounds;
  const calls = [];
  const win = { getBounds: () => bounds, isFullScreen: () => true,
    setFullScreen: v => calls.push(v), setBounds: b => { calls.push(b); bounds = b; } };
  positionWindow(win, tv, true);
  positionWindow(win, tv, true);
  assert.deepEqual(calls, [false, tv.bounds, true]);
});
test('native is the default and overrides are independent, including legacy primary preferences', () => {
  const primary = outputTarget(screen, null);
  const other = outputTarget(screen, tv.id);
  const old = { width: 1920, height: 1080, hz: 60 };
  const custom = { width: 3840, height: 2160, hz: 120 };
  const settings = { displayMode: old };
  assert.equal(modeFor(undefined, primary), null);
  assert.equal(modeFor(settings, other), null);
  assert.equal(modeFor(settings, primary), old);
  settings.displayModes = { [tv.id]: custom, [monitor.id]: null };
  assert.equal(modeFor(settings, primary), null);
  assert.equal(modeFor(settings, other), custom);
});
