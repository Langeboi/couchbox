const { app, BrowserWindow, ipcMain, protocol, net, powerSaveBlocker, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { JsonFile, DEFAULT_CONFIG } = require('./store.cjs');
const { SYSTEMS } = require('./emulators.cjs');
const { scanLibrary } = require('./scanner.cjs');
const { scanStores, STORES } = require('./launchers.cjs');
const { Metadata } = require('./metadata.cjs');
const { Launcher, emulatorStatus, systemDef } = require('./launcher.cjs');
const { Profiles } = require('./profiles.cjs');
const { SaveManager } = require('./saves.cjs');
const { NasSync } = require('./nas.cjs');

const isDev = !!process.env.COUCHBOX_DEV;
const helpersDir = app.isPackaged ? path.join(process.resourcesPath, 'helpers') : path.join(__dirname, 'helpers');

if (!app.requestSingleInstanceLock()) app.quit();

protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win = null;
let config, library, metaCache, metadata, launcher, profiles, saves, nas, xinput = null;
let lastPads = [];

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/**
 * The cover keeps Couchbox on top while a game starts or closes, then steps aside.
 * starting / resuming / closing: Couchbox shows a loading screen above everything.
 * ready: the game is up, Couchbox hides behind it.
 */
let covering = false;
function cover({ phase, gameId, pc }) {
  if (!win) return;
  send('cover', { phase, gameId, pc: !!pc });
  if (phase === 'ready' || phase === 'peek') {
    covering = false;
    win.setAlwaysOnTop(false);
    win.hide();
  } else {
    covering = true;
    if (!win.isVisible()) win.show();
    win.setAlwaysOnTop(true, 'screen-saver');
    win.focus();
  }
}

function bringToFront() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true, 'screen-saver');
  win.focus();
  setTimeout(() => { if (win && !covering) win.setAlwaysOnTop(false); }, 800);
}

// ---------- state ----------

const local = (f) => `media://local/${encodeURIComponent(f)}`;
const cached = (f) => `media://cache/${f}`;

/** IGDB platform id for metadata lookups. PC store games are "PC (Windows)". */
function igdbPlatform(sysId) {
  return SYSTEMS.find((s) => s.id === sysId)?.igdb ?? 6;
}

function gameView(g) {
  const meta = metaCache.data[g.id] || null;
  const pd = profiles.current().data;
  const pt = pd.playtime[g.id] || { seconds: 0, lastPlayed: null, sessions: 0 };
  // Store artwork (Steam's own library art) is made for this, so it wins over IGDB for PC games.
  const storeCover = g.localArt ? local(g.localArt) : g.storeArt?.cover ? cached(g.storeArt.cover) : null;
  const storeHero = g.localHero ? local(g.localHero) : g.storeArt?.hero ? cached(g.storeArt.hero) : null;
  const metaCover = meta?.cover ? cached(meta.cover) : null;
  const { art, launch, ...rest } = g;
  return {
    ...rest,
    pc: !!g.store,
    title: g.store ? g.name : meta?.found ? meta.title : g.name,
    meta,
    cover: g.store ? storeCover || metaCover : metaCover || storeCover,
    hero: (g.store ? storeHero : null) || (meta?.hero ? cached(meta.hero) : null),
    playtime: pt,
    settings: { ...(config.data.gameSettings[g.id] || {}), favorite: pd.favorites.includes(g.id) },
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
  for (const st of STORES) {
    systems.push({ id: st.id, name: st.name, color: st.color, emulator: st.id, folder: '', installed: config.data.pcStores?.[st.id] !== false, pc: true });
  }
  return {
    config: config.data,
    systems,
    emulators: emus,
    games: library.data.games.map(gameView),
    sessions: launcher.list(),
    profiles: profiles.list(),
    activeProfile: profiles.activeId,
    nas: nas.status,
    saves: managedSaves() ? saves.status(config.data, emus) : null,
    pads: lastPads,
    platform: process.platform,
    version: app.getVersion(),
  };
}

let scanning = null;
/** Finds emulator games in the ROM folders and PC games from the installed stores. */
function rescan() {
  if (scanning) return scanning;
  scanning = (async () => {
    const prev = new Map(library.data.games.map((g) => [g.id, g]));
    const first = !library.data.scannedAt;
    // COUCHBOX_STORE_PATHS lets development builds point the store scanners at test folders.
    let storeOpts = {};
    try { storeOpts = JSON.parse(process.env.COUCHBOX_STORE_PATHS || '{}'); } catch {}
    const pc = await scanStores(config.data, storeOpts);
    library.data.games = [...scanLibrary(config.data), ...pc]
      .map((g) => ({ ...g, addedAt: prev.get(g.id)?.addedAt ?? (first ? 0 : Date.now()), storeArt: prev.get(g.id)?.storeArt }))
      .sort((a, b) => a.name.localeCompare(b.name));
    library.data.scannedAt = Date.now();
    library.save();
    fetchStoreArt();
    return fullState();
  })().finally(() => { scanning = null; });
  return scanning;
}

/** Downloads Steam's cover and hero art for games that don't have it cached locally. */
async function fetchStoreArt() {
  let changed = false;
  for (const g of library.data.games) {
    if (!g.art || g.storeArt?.tried) continue;
    const storeArt = { tried: true, cover: null, hero: null };
    try {
      if (!g.localArt && g.art.cover) storeArt.cover = await metadata.download(g.art.cover, path.join(metadata.mediaDir, `${g.id}-store-cover.jpg`));
      if (!g.localHero && g.art.hero) storeArt.hero = await metadata.download(g.art.hero, path.join(metadata.mediaDir, `${g.id}-store-hero.jpg`));
    } catch { continue; } // offline: try again next scan
    g.storeArt = storeArt;
    changed = true;
  }
  if (changed) { library.save(); send('state', fullState()); }
}

async function fetchAllMetadata(force = false) {
  const igdb = config.data.igdb;
  if (!igdb.clientId || !igdb.clientSecret) return { ok: false, error: 'Add your IGDB client ID and secret in Settings first.' };
  const todo = library.data.games.filter((g) => force || !metaCache.data[g.id]);
  let done = 0;
  for (const g of todo) {
    try { await metadata.fetch(g, igdbPlatform(g.system), igdb, force); } catch (e) { send('toast', { kind: 'error', text: e.message }); return { ok: false, error: e.message }; }
    done++;
    send('meta-progress', { done, total: todo.length, game: gameView(g) });
  }
  return { ok: true, count: done };
}

// ---------- profiles, saves, NAS ----------

/** Per-profile save folders are used when there's more than one profile, or saves sync to a NAS. */
function managedSaves() {
  return config.data.separateSaves !== false && (profiles.list().length > 1 || !!config.data.nas?.enabled);
}

function linkSaves() {
  if (!managedSaves()) return;
  saves.linkAll(config.data, emulatorStatus(config.data), profiles.activeId);
}

let nasPending = false;
/** Sync saves with the NAS, unless a game is being played right now (then later). */
async function syncNas() {
  if (!config.data.nas?.enabled) return nas.status;
  if (launcher.active()) { nasPending = true; return nas.status; }
  nasPending = false;
  profiles.flush();
  send('nas', { ...nas.status, state: 'syncing' });
  const st = await nas.sync(config.data);
  if (st.pulled) { profiles.reloadAll(); send('state', fullState()); }
  send('nas', st);
  return st;
}

/** Back+Start or Guide: suspend whatever is playing and show Couchbox. */
async function goHome() {
  const act = launcher.active();
  // Show Couchbox first so the game window shrinking away is never seen.
  bringToFront();
  if (act) {
    if (config.data.quickResume === false) launcher.close(act.game.id);
    else await launcher.suspend(act.game.id);
  }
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
  config.data = { ...structuredClone(DEFAULT_CONFIG), ...config.data, igdb: { ...DEFAULT_CONFIG.igdb, ...config.data.igdb }, nas: { ...DEFAULT_CONFIG.nas, ...config.data.nas }, pcStores: { ...DEFAULT_CONFIG.pcStores, ...config.data.pcStores } };
  library = new JsonFile(dir, 'library.json', { games: [], scannedAt: null });
  metaCache = new JsonFile(dir, 'metadata.json', {});
  profiles = new Profiles(dir);
  saves = new SaveManager(dir, profiles);
  nas = new NasSync(profiles.root);
  metadata = new Metadata(dir, metaCache);

  launcher = new Launcher({
    helpersDir,
    dataDir: dir,
    onChange: pushSessions,
    onCover: cover,
    openUrl: (url) => { shell.openExternal(url).catch((e) => send('toast', { kind: 'error', text: e.message })); return null; },
    beforeLaunch: (emuId, exe) => {
      if (!managedSaves()) return '';
      if (emuId === 'retroarch') return saves.retroarchLines(profiles.activeId);
      saves.link(config.data, emuId, exe, profiles.activeId);
      return '';
    },
    onExit: ({ game, playedMs, endedAt, error, profileId }) => {
      const secs = Math.max(0, Math.round(playedMs / 1000));
      const pd = profiles.profileData(profileId || profiles.activeId);
      const pt = pd.data.playtime[game.id] || { seconds: 0, lastPlayed: null, sessions: 0 };
      // Ignore launches that died instantly (bad path, crash on boot).
      if (secs >= 10) { pt.seconds += secs; pt.sessions += 1; }
      pt.lastPlayed = endedAt;
      pd.data.playtime[game.id] = pt;
      pd.save();
      if (secs >= 10 || nasPending) setTimeout(syncNas, 3000);
      if (!launcher.active()) { covering = false; bringToFront(); send('cover', { phase: 'done', gameId: game.id }); }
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
      if (!library.data.games.some((g) => g.localArt === file || g.localHero === file)) return new Response('forbidden', { status: 403 });
    } else return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString()).then((res) => {
      const headers = new Headers(res.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(res.body, { status: res.status, headers });
    });
  });

  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!config.data.startOnLogin });
  powerSaveBlocker.start('prevent-display-sleep');

  // Scan on every start so newly installed PC games show up without a manual rescan.
  rescan().then((st) => send('state', st));
  linkSaves();
  syncNas();
  setInterval(() => { if (config.data.nas?.enabled) syncNas(); }, 15 * 60 * 1000);
  createWindow();
  startXInput();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  xinput?.kill();
  for (const f of [config, library, metaCache, profiles]) f?.flush();
});
app.on('window-all-closed', () => app.quit());

// ---------- IPC ----------

ipcMain.handle('state', () => fullState());
ipcMain.handle('rescan', () => rescan());
ipcMain.handle('meta:fetchAll', (_e, force) => fetchAllMetadata(!!force));
ipcMain.handle('meta:fetch', async (_e, id) => {
  const g = library.data.games.find((x) => x.id === id);
  if (!g) return null;
  await metadata.fetch(g, igdbPlatform(g.system), config.data.igdb, true);
  return gameView(g);
});

ipcMain.handle('config:save', (_e, patch) => {
  const wasManaged = managedSaves();
  Object.assign(config.data, patch);
  config.save();
  if (managedSaves()) linkSaves();
  else if (wasManaged) saves.unlinkAll(config.data, emulatorStatus(config.data), profiles.activeId);
  if (patch.nas) syncNas();
  if (patch.pcStores) return rescan();
  if ('startOnLogin' in patch && app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!patch.startOnLogin });
  return fullState();
});

ipcMain.handle('game:settings', (_e, id, settings) => {
  const { favorite, ...rest } = settings;
  if (favorite !== undefined) {
    const pd = profiles.current();
    pd.data.favorites = pd.data.favorites.filter((x) => x !== id);
    if (favorite) pd.data.favorites.push(id);
    pd.save();
  }
  if (Object.keys(rest).length) {
    config.data.gameSettings[id] = { ...(config.data.gameSettings[id] || {}), ...rest };
    config.save();
  }
  const g = library.data.games.find((x) => x.id === id);
  return g ? gameView(g) : null;
});

ipcMain.handle('game:launch', async (_e, id) => {
  const g = library.data.games.find((x) => x.id === id);
  if (!g) return { ok: false, error: 'Game not found. Try rescanning.' };
  try {
    const r = await launcher.launch(config.data, g, profiles.activeId);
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
// While a PC game waits on its store (sign-in, update), let the player see the store's window.
ipcMain.handle('cover:peek', (_e, gameId) => cover({ phase: 'peek', gameId }));
ipcMain.handle('display:modes', () => launcher.displayModes());

ipcMain.handle('power', (_e, action) => {
  const win32 = process.platform === 'win32';
  switch (action) {
    case 'sleep':
      if (win32) execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
      break;
    case 'restart':
    case 'shutdown':
      // Close suspended games properly first so emulators save their resume state, then back up to the NAS.
      launcher.closeAll().then(() => syncNas()).then(() => { if (win32) execFile('shutdown', [action === 'restart' ? '/r' : '/s', '/t', '0']); });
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

// ---------- profile IPC ----------

ipcMain.handle('profiles:create', (_e, name) => {
  const wasManaged = managedSaves();
  const p = profiles.create(name);
  if (!wasManaged) linkSaves(); // second profile: start keeping saves per profile
  syncNas();
  return { profile: p, state: fullState() };
});
ipcMain.handle('profiles:update', (_e, id, patch) => { profiles.update(id, patch); return fullState(); });
ipcMain.handle('profiles:remove', (_e, id) => { profiles.remove(id); return fullState(); });
ipcMain.handle('profiles:switch', async (_e, id, closeGames) => {
  if (id === profiles.activeId) return { ok: true, state: fullState() };
  if (launcher.list().length) {
    if (!closeGames) return { ok: false, needsClose: launcher.list().length };
    await launcher.closeAll();
    await new Promise((r) => { const t = setInterval(() => { if (!launcher.list().length) { clearInterval(t); r(); } }, 250); setTimeout(() => { clearInterval(t); r(); }, 20000); });
  }
  profiles.flush();
  profiles.setActive(id);
  linkSaves();
  syncNas();
  return { ok: true, state: fullState() };
});
ipcMain.handle('nas:sync', () => syncNas());
