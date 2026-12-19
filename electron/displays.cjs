// Electron uses device-independent coordinates for window placement. Chromium
// renders at the Windows device scale automatically, even across mixed-DPI screens.
function selectedDisplay(screen, id) {
  return screen.getAllDisplays().find(d => d.id === id) || screen.getPrimaryDisplay();
}

function displayState(screen, id) {
  const preferred = selectedDisplay(screen, id);
  const primary = screen.getPrimaryDisplay().id;
  return {
    activeDisplay: preferred.id,
    displays: screen.getAllDisplays().map((d, i) => ({
      id: d.id, name: d.label || 'Display ' + (i + 1), primary: d.id === primary,
      width: Math.round(d.bounds.width * d.scaleFactor),
      height: Math.round(d.bounds.height * d.scaleFactor),
      hz: d.displayFrequency,
    })),
  };
}

function outputTarget(screen, id) {
  const display = selectedDisplay(screen, id);
  const { x, y, width, height } = display.bounds;
  const point = screen.dipToScreenPoint({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) });
  return { id: display.id, primary: display.id === screen.getPrimaryDisplay().id, point: 'at:' + point.x + ',' + point.y };
}

function modeFor(settings, display) {
  if (Object.hasOwn(settings?.displayModes || {}, display.id)) return settings.displayModes[display.id];
  // Pre-0.5 overrides were always for the primary display.
  return display.primary ? settings?.displayMode || null : null;
}

function positionWindow(win, target, fullscreen) {
  const bounds = win.getBounds();
  if (['x', 'y', 'width', 'height'].every(k => target.bounds[k] === bounds[k])) return;
  if (win.isFullScreen()) win.setFullScreen(false);
  win.setBounds(target.bounds);
  if (fullscreen) win.setFullScreen(true);
}

module.exports = { selectedDisplay, displayState, outputTarget, modeFor, positionWindow };
