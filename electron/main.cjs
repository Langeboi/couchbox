const { app, BrowserWindow, ipcMain, protocol, net, powerSaveBlocker, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { JsonFile, DEFAULT_CONFIG } = require('./store.cjs');
const { SYSTEMS } = require('./emulators.cjs');
const { scanLibrary } = require('./scanner.cjs');
const { Metadata } = require('./metadata.cjs');
const { Launcher, emulatorStatus, systemDef } = require('./launcher.cjs');

const isDev = !!process.env.COUCHBOX_DEV;
const helpersDir = app.isPackaged ? path.join(process.resourcesPath, 'helpers') : path.join(__dirname, 'helpers');

if (!app.requestSingleInstanceLock()) app.quit();

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win = null;
let config, library, metaCache, playtime, metadata, launcher, xinput = null;
let lastPads = [];

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function bringToFront() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true, 'screen-saver');
  win.focus();
  setTimeout(() => win && win.setAlwaysOnTop(false), 800);
}

// ---------- state ----------

function gameView(g) {
  const meta = metaCache.data[g.id] || null;
  const pt = playtime.data[g.id] || { seconds: 0, lastPlayed: null, sessions: 0 };
  return {
    ...g,
    title: meta?.found ? meta.title : g.name,
    meta,
    cover: meta?.cover ? `media://cache/${meta.cover}` : g.localArt ? `media://local/${encodeURIComponent(g.localArt)}` : null,
    hero: meta?.hero ? `media://cache/${meta.hero}` : null,
    playtime: pt,
    settings: config.data.gameSettings[g.id] || {},
  };
}

function fullState() {
  const emus = emulatorStatus(config.data);
  const systems = SYSTEMS.map((s) => {
    const d = systemDef(config.data, s.id);
    return {
      id: s.id,
      name: s.name,
      color: s.color,
      emulator: d.emulator,
      folder: d.folder || path.join(config.data.romRoot, s.id),
      installed: !!emus.find((e) => e.id === d.emulator)?.path,
    };
  });
  return {
    config: config.data,
    systems,
    emulators: emus,
    games: library.data.games.map(gameView),
    sessions: launcher.list(),
    pads: lastPads,
    platform: process.platform,
    version: app.getVersion(),
  };
}

function rescan() {
  const prev = new Map(library.data.games.map((g) => [g.id, g.addedAt]));
  const first = !library.data.scannedAt;
  library.data.games = scanLibrary(config.data).map((g) => ({ ...g, addedAt: prev.get(g.id) || (first ? 0 : Date.now()) }));
  library.data.scannedAt = Date.now();
  library.save();
  return fullState();
}

async function fetchAllMetadata(force = false) {
  const igdb = config.data.igdb;
  if (!igdb.clientId || !igdb.clientSecret) return { ok: false, error: 'Add your IGDB client ID and secret in Settings first.' };
  const todo = library.data.games.filter((g) => force || !metaCache.data[g.id]);
  let done = 0;
  for (const g of todo) {
    const sys = SYSTEMS.find((s) => s.id === g.system);
    try { await metadata.fetch(g, sys.igdb, igdb, force); } catch (e) { send('toast', { kind: 'error', text: e.message }); return { ok: false, error: e.message }; }
    done++;
    send('meta-progress', { done, total: todo.length, game: gameView(g) });
  }
  return { ok: true, count: done };
}

/** Back+Start or Guide: suspend whatever is playing and show Couchbox. */
async function goHome() {
  const act = launcher.active();
  if (act) {
    if (config.data.quickResume === false) launcher.close(act.game.id);
    else await launcher.suspend(act.game.id);
  }
  bringToFront();
  send('home', {});
}

function pushSessions() {
  send('sessions', launcher.list());
}

// ---------- XInput helper (battery, guide button, quit combo) ----------

function startXInput() {
  if (process.platform !== 'win32') return;
  const script = path.join(helpersDir, 'xinput.ps1');
  xinput = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-HoldMs', String(config.data.quitComboMs || 1500)], { windowsHide: true });
  let buf = '';
  xinput.stdout.on('data', (chunk) => {
    buf += chunk.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'pads') { lastPads = msg.pads; send('pads', lastPads); }
      else if (msg.type === 'combo' || msg.type === 'guide') goHome();
    }
  });
  xinput.on('exit', () => { xinput = null; setTimeout(() => { if (!app.isQuitting) startXInput(); }, 5000); });
}

// ---------- window ----------

function createWindow() {
  const { bounds } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    ...bounds,
    fullscreen: !isDev,
    frame: isDev,
    backgroundColor: '#16171a',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => { win.show(); win.focus(); });
  if (isDev) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => { win = null; });
}

app.on('second-instance', bringToFront);

app.whenReady().then(() => {
  const dir = app.getPath('userData');
  config = new JsonFile(dir, 'config.json', DEFAULT_CONFIG);
  config.data = { ...structuredClone(DEFAULT_CONFIG), ...config.data, igdb: { ...DEFAULT_CONFIG.igdb, ...config.data.igdb } };
  library = new JsonFile(dir, 'library.json', { games: [], scannedAt: null });
  metaCache = new JsonFile(dir, 'metadata.json', {});
  playtime = new JsonFile(dir, 'playtime.json', {});
  metadata = new Metadata(dir, metaCache);

  launcher = new Launcher({
    helpersDir,
    dataDir: dir,
    onChange: pushSessions,
    onExit: ({ game, playedMs, endedAt, error }) => {
      const secs = Math.max(0, Math.round(playedMs / 1000));
      const pt = playtime.data[game.id] || { seconds: 0, lastPlayed: null, sessions: 0 };
      // Ignore launches that died instantly (bad path, crash on boot).
      if (secs >= 10) { pt.seconds += secs; pt.sessions += 1; }
      pt.lastPlayed = endedAt;
      playtime.data[game.id] = pt;
      playtime.save();
      if (!launcher.active()) bringToFront();
      send('game-ended', { gameId: game.id, seconds: secs, error, game: gameView(game) });
    },
  });

  protocol.handle('media', (req) => {
    const u = new URL(req.url);
    let file;
    if (u.host === 'cache') file = path.join(metadata.mediaDir, path.basename(decodeURIComponent(u.pathname)));
    else if (u.host === 'local') {
      file = decodeURIComponent(u.pathname.slice(1));
      // Only serve art files that belong to a scanned game.
      if (!library.data.games.some((g) => g.localArt === file)) return new Response('forbidden', { status: 403 });
    } else return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!config.data.startOnLogin });
  powerSaveBlocker.start('prevent-display-sleep');

  if (!library.data.scannedAt) rescan();
  createWindow();
  startXInput();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  xinput?.kill();
  for (const f of [config, library, metaCache, playtime]) f?.flush();
});
app.on('window-all-closed', () => app.quit());

// ---------- IPC ----------

ipcMain.handle('state', () => fullState());
ipcMain.handle('rescan', () => rescan());
ipcMain.handle('meta:fetchAll', (_e, force) => fetchAllMetadata(!!force));
ipcMain.handle('meta:fetch', async (_e, id) => {
  const g = library.data.games.find((x) => x.id === id);
  if (!g) return null;
  const sys = SYSTEMS.find((s) => s.id === g.system);
  await metadata.fetch(g, sys.igdb, config.data.igdb, true);
  return gameView(g);
});

ipcMain.handle('config:save', (_e, patch) => {
  Object.assign(config.data, patch);
  config.save();
  if ('startOnLogin' in patch && app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!patch.startOnLogin });
  return fullState();
});

ipcMain.handle('game:settings', (_e, id, settings) => {
  const cur = config.data.gameSettings[id] || {};
  config.data.gameSettings[id] = { ...cur, ...settings };
  config.save();
  const g = library.data.games.find((x) => x.id === id);
  return g ? gameView(g) : null;
});

ipcMain.handle('game:launch', async (_e, id) => {
  const g = library.data.games.find((x) => x.id === id);
  if (!g) return { ok: false, error: 'Game not found. Try rescanning.' };
  try {
    const r = await launcher.launch(config.data, g);
    send('game-started', r);
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('game:suspend', (_e, id) => launcher.suspend(id));
ipcMain.handle('game:resume', (_e, id) => launcher.resume(id));
ipcMain.handle('game:close', (_e, id) => launcher.close(id));
ipcMain.handle('window:minimize', () => win?.minimize());
ipcMain.handle('display:modes', () => launcher.displayModes());

ipcMain.handle('power', (_e, action) => {
  const win32 = process.platform === 'win32';
  switch (action) {
    case 'sleep':
      if (win32) execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
      break;
    case 'restart':
    case 'shutdown':
      // Close suspended games properly first so emulators save their resume state.
      launcher.closeAll().then(() => { if (win32) execFile('shutdown', [action === 'restart' ? '/r' : '/s', '/t', '0']); });
      break;
    case 'desktop':
      // In shell mode Explorer isn't running yet, so start it before leaving.
      if (win32) execFile('tasklist', ['/FI', 'IMAGENAME eq explorer.exe', '/NH'], (err, out) => {
        if (!String(out).toLowerCase().includes('explorer.exe')) spawn('explorer.exe', [], { detached: true, stdio: 'ignore' }).unref();
        app.quit();
      });
      else app.quit();
      break;
  }
});
