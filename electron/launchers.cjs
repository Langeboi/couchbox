// Finds games installed through PC stores: Steam, Epic Games, EA app and Rockstar Games Launcher.
// Each store keeps its own list of installed games on disk or in the registry, so no store
// needs to be running and no account sign-in is needed to list them.
//
// Every game comes back as { id, system, store, name, file, installDir, launch, localArt, localHero, art }.
// `launch` is either { type: 'url', url } (handed to the store, so DRM and cloud saves keep working)
// or { type: 'exe', exe, args, cwd }.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const STORES = [
  { id: 'steam', name: 'Steam', color: '#2a475e' },
  { id: 'epic', name: 'Epic Games', color: '#3a3a3a' },
  { id: 'ea', name: 'EA app', color: '#5a2a2a' },
  { id: 'rockstar', name: 'Rockstar Games', color: '#6b5a1f' },
];

function gameId(store, key) {
  return crypto.createHash('sha1').update(store + '|' + String(key).toLowerCase()).digest('hex').slice(0, 16);
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '').toLowerCase();

// ---------- registry ----------

/**
 * Reads a registry key (and its subkeys with recursive) through reg.exe.
 * Returns { 'HKEY_...\\Key': { ValueName: 'data' } }, or {} when the key is missing.
 */
function regQuery(key, recursive = false) {
  if (process.platform !== 'win32') return Promise.resolve({});
  return new Promise((resolve) => {
    const args = ['query', key];
    if (recursive) args.push('/s');
    execFile('reg.exe', args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 20000 }, (err, stdout) => {
      resolve(err && !stdout ? {} : parseReg(String(stdout || '')));
    });
  });
}

function parseReg(text) {
  const out = {};
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    if (/^HKEY_/.test(raw)) { cur = out[raw.trim()] = {}; continue; }
    const m = cur && raw.match(/^\s{2,}(.*?)\s{4}(REG_\w+)\s{4}(.*)$/);
    if (m) cur[m[1]] = m[3].trim();
    else if (cur && /^\s{2,}(.*?)\s{4}(REG_\w+)\s*$/.test(raw)) cur[raw.trim().split(/\s{4}/)[0]] = '';
  }
  return out;
}

const regValue = async (key, name) => (await regQuery(key))[key.replace(/^HKLM\\/, 'HKEY_LOCAL_MACHINE\\').replace(/^HKCU\\/, 'HKEY_CURRENT_USER\\')]?.[name] || null;

// ---------- Steam ----------

/** Minimal parser for Valve's KeyValues text format (.vdf / .acf). */
function parseVdf(text) {
  const root = {};
  const stack = [root];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])/g;
  let key = null;
  let m;
  while ((m = re.exec(text))) {
    const top = stack[stack.length - 1];
    if (m[2] === '{') { const obj = {}; if (key !== null) top[key.toLowerCase()] = obj; stack.push(obj); key = null; }
    else if (m[2] === '}') { stack.pop(); if (!stack.length) break; key = null; }
    else if (key === null) key = m[1];
    else { top[key.toLowerCase()] = m[1].replace(/\\\\/g, '\\'); key = null; }
  }
  return root;
}

// Steam installs these alongside games; they're tools, not games.
const STEAM_SKIP_IDS = new Set(['228980', '250820', '1070560', '1391110', '1628350', '1493710', '2180100', '1826330', '1161040', '961940', '1580130', '1887720']);
const STEAM_SKIP_NAME = /redistributable|steamworks common|steam linux runtime|^proton|steamvr|dedicated server|benchmark$/i;

async function steamRoot(opts) {
  if (opts.steamPath) return opts.steamPath;
  const reg = (await regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath'))
    || (await regValue('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'));
  if (reg) return reg.replace(/\//g, path.sep);
  const guess = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam');
  return isDir(guess) ? guess : null;
}

/** Looks for Steam's own cached artwork. Newer clients keep it in per-app folders. */
function steamArt(root, appid, name) {
  const cache = path.join(root, 'appcache', 'librarycache');
  const flat = path.join(cache, `${appid}_${name}.jpg`);
  if (isFile(flat)) return flat;
  const dir = path.join(cache, String(appid));
  const direct = path.join(dir, `${name}.jpg`);
  if (isFile(direct)) return direct;
  try {
    for (const sub of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!sub.isDirectory()) continue;
      const p = path.join(dir, sub.name, `${name}.jpg`);
      if (isFile(p)) return p;
    }
  } catch {}
  return null;
}

async function scanSteam(opts = {}) {
  const root = await steamRoot(opts);
  if (!root || !isDir(root)) return [];
  const libs = new Set([norm(root)]);
  const libPaths = [root];
  const vdf = read(path.join(root, 'steamapps', 'libraryfolders.vdf')) || read(path.join(root, 'config', 'libraryfolders.vdf'));
  if (vdf) {
    const lf = parseVdf(vdf).libraryfolders || {};
    for (const v of Object.values(lf)) {
      const p = typeof v === 'string' ? v : v?.path;
      if (p && !libs.has(norm(p))) { libs.add(norm(p)); libPaths.push(p); }
    }
  }
  const games = [];
  const seen = new Set();
  for (const lib of libPaths) {
    const apps = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(apps).filter((f) => /^appmanifest_\d+\.acf$/i.test(f)); } catch { continue; }
    for (const f of files) {
      const st = parseVdf(read(path.join(apps, f)) || '').appstate;
      if (!st?.appid || seen.has(st.appid)) continue;
      const name = st.name || st.userconfig?.name;
      if (!name || STEAM_SKIP_IDS.has(st.appid) || STEAM_SKIP_NAME.test(name)) continue;
      // StateFlags bit 4 = fully installed. Games mid-download or uninstalled are skipped.
      if (st.stateflags && !(Number(st.stateflags) & 4)) continue;
      seen.add(st.appid);
      const installDir = path.join(apps, 'common', st.installdir || name);
      games.push({
        id: gameId('steam', st.appid),
        system: 'steam',
        store: 'steam',
        storeId: st.appid,
        name,
        file: installDir,
        installDir,
        launch: { type: 'url', url: `steam://rungameid/${st.appid}` },
        localArt: steamArt(root, st.appid, 'library_600x900'),
        localHero: steamArt(root, st.appid, 'library_hero'),
        art: {
          cover: `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${st.appid}/library_600x900_2x.jpg`,
          hero: `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${st.appid}/library_hero.jpg`,
        },
      });
    }
  }
  return games;
}

// ---------- Epic Games ----------

async function scanEpic(opts = {}) {
  const dir = opts.epicManifests || path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /\.item$/i.test(f)); } catch { return []; }
  const games = [];
  for (const f of files) {
    let m;
    try { m = JSON.parse(read(path.join(dir, f))); } catch { continue; }
    if (!m?.AppName || !m.DisplayName || m.bIsIncompleteInstall) continue;
    // Unreal Engine versions and plugins are also listed here.
    const cats = (m.AppCategories || []).map((c) => String(c).toLowerCase());
    if (cats.length && !cats.includes('games')) continue;
    // DLC is installed into its parent game's folder and has a MainGameAppName that differs.
    if (m.MainGameAppName && m.MainGameAppName !== m.AppName) continue;
    if (!m.InstallLocation || !isDir(m.InstallLocation)) continue;
    const ns = m.CatalogNamespace || m.MainGameCatalogNamespace;
    const item = m.CatalogItemId || m.MainGameCatalogItemId;
    const appId = ns && item ? `${ns}%3A${item}%3A${m.AppName}` : m.AppName;
    games.push({
      id: gameId('epic', m.AppName),
      system: 'epic',
      store: 'epic',
      storeId: m.AppName,
      name: m.DisplayName,
      file: m.InstallLocation,
      installDir: m.InstallLocation,
      launch: { type: 'url', url: `com.epicgames.launcher://apps/${appId}?action=launch&silent=true` },
      localArt: null,
      localHero: null,
      art: null,
    });
  }
  return games;
}

// ---------- EA app (and Origin) ----------

/**
 * EA's own game list is encrypted, but every EA app / Origin install has
 * __Installer\installerdata.xml in its folder, which names the game and its offer ids.
 */
function readEaInstall(dir) {
  const xml = read(path.join(dir, '__Installer', 'installerdata.xml'));
  if (!xml) return null;
  const ids = [...xml.matchAll(/<contentID>\s*([^<\s]+)\s*<\/contentID>/gi)].map((m) => m[1]);
  const title = xml.match(/<gameTitle[^>]*locale="en_US"[^>]*>([^<]+)</i)?.[1]
    || xml.match(/<gameTitle[^>]*>([^<]+)</i)?.[1]
    || null;
  const exeRef = xml.match(/<filePath>\s*([^<]+?)\s*<\/filePath>/i)?.[1] || null;
  return { ids, title: title && decodeXml(title.trim()), exeRef };
}

const decodeXml = (s) => s.replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

async function eaCandidateDirs(opts) {
  const dirs = new Map(); // norm(dir) -> { dir, name }
  const add = (dir, name) => { if (dir && !dirs.has(norm(dir))) dirs.set(norm(dir), { dir, name: name || null }); };
  for (const d of opts.eaDirs || []) add(d);
  if (process.platform === 'win32' && !opts.eaDirs) {
    // Uninstall entries list every installed program with its folder.
    for (const key of ['HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall']) {
      for (const v of Object.values(await regQuery(key, true))) {
        if (v.InstallLocation && /electronic arts|^ea\b|respawn|bioware|dice|criterion|maxis|codemasters/i.test(v.Publisher || '')) add(v.InstallLocation.replace(/^"|"$/g, ''), v.DisplayName);
      }
    }
    // The EA app's default game folders.
    const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
    for (const base of pf.flatMap((p) => [path.join(p, 'EA Games'), path.join(p, 'Origin Games'), path.join(p, 'Electronic Arts')])) {
      try { for (const e of fs.readdirSync(base, { withFileTypes: true })) if (e.isDirectory()) add(path.join(base, e.name)); } catch {}
    }
  }
  return [...dirs.values()];
}

async function scanEa(opts = {}) {
  const games = [];
  for (const { dir, name } of await eaCandidateDirs(opts)) {
    const info = readEaInstall(dir);
    if (!info) continue;
    const title = name || info.title || path.basename(dir);
    let launch;
    if (info.ids.length) launch = { type: 'url', url: `origin2://game/launch?offerIds=${info.ids.join(',')}&autoDownload=1` };
    else {
      const exe = info.exeRef && path.join(dir, info.exeRef.replace(/^\[[^\]]*\]/, ''));
      if (!exe || !isFile(exe)) continue;
      launch = { type: 'exe', exe, args: [], cwd: path.dirname(exe) };
    }
    games.push({
      id: gameId('ea', info.ids[0] || dir),
      system: 'ea',
      store: 'ea',
      storeId: info.ids[0] || null,
      name: title,
      file: dir,
      installDir: dir,
      launch,
      localArt: null,
      localHero: null,
      art: null,
    });
  }
  return games;
}

// ---------- Rockstar Games Launcher ----------

// Rockstar titles start through a small bootstrapper that hands over to the launcher.
const ROCKSTAR_EXES = ['PlayGTAV.exe', 'PlayRDR2.exe', 'PlayMaxPayne3.exe', 'LANoire.exe', 'GTAIV.exe', 'Bully.exe', 'GTA5.exe', 'RDR2.exe', 'RDR.exe', 'MaxPayne3.exe'];

async function scanRockstar(opts = {}) {
  let entries = opts.rockstarEntries; // [{ name, dir }] in tests
  let launcherExe = opts.rockstarLauncher || null;
  if (!entries) {
    entries = [];
    const reg = await regQuery('HKLM\\SOFTWARE\\WOW6432Node\\Rockstar Games', true);
    for (const [key, v] of Object.entries(reg)) {
      const name = key.split('\\').pop();
      if (!v.InstallFolder) continue;
      if (/^launcher$/i.test(name)) { launcherExe = path.join(v.InstallFolder, 'Launcher.exe'); continue; }
      if (/social club|rockstar games$/i.test(name)) continue;
      entries.push({ name, dir: v.InstallFolder });
    }
  }
  const games = [];
  for (const { name, dir } of entries) {
    if (!isDir(dir)) continue;
    const exe = ROCKSTAR_EXES.map((x) => path.join(dir, x)).find(isFile);
    let launch;
    if (launcherExe && isFile(launcherExe)) launch = { type: 'exe', exe: launcherExe, args: ['-launchTitleInFolder', dir], cwd: path.dirname(launcherExe) };
    else if (exe) launch = { type: 'exe', exe, args: [], cwd: dir };
    else continue;
    games.push({
      id: gameId('rockstar', name),
      system: 'rockstar',
      store: 'rockstar',
      storeId: name,
      name,
      file: dir,
      installDir: dir,
      launch,
      localArt: null,
      localHero: null,
      art: null,
    });
  }
  return games;
}

// ---------- all stores ----------

const SCANNERS = { steam: scanSteam, epic: scanEpic, ea: scanEa, rockstar: scanRockstar };

/**
 * @param {{ pcStores?: Record<string, boolean> }} config
 * @param {object} opts path overrides, used by tests
 */
async function scanStores(config, opts = {}) {
  const enabled = config.pcStores || {};
  const results = await Promise.all(STORES.map(async (s) => {
    if (enabled[s.id] === false) return [];
    try { return await SCANNERS[s.id](opts); } catch (e) { console.error(`[stores] ${s.id}:`, e.message); return []; }
  }));
  // A Rockstar game bought on Steam or Epic also shows up under Rockstar's registry key.
  // Keep the store copy, since that's the one that has to be launched through its store.
  const dirs = new Set();
  const out = [];
  for (const g of results.flat()) {
    const d = norm(g.installDir);
    if (dirs.has(d)) continue;
    dirs.add(d);
    out.push({ ...g, name: g.name.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

module.exports = { STORES, scanStores, scanSteam, scanEpic, scanEa, scanRockstar, parseVdf, parseReg };
