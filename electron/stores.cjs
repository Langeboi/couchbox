const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');

const stores = [
  { id: 'steam', name: 'Steam', color: '#66c0f4' },
  { id: 'epic', name: 'Epic Games', color: '#b8b8ba' },
  { id: 'ea', name: 'EA app', color: '#ff684d' },
  { id: 'rockstar', name: 'Rockstar Games', color: '#fcaf17' },
];

// Rockstar has no launch protocol. Each title ships a small bootstrapper that
// starts the Rockstar Games Launcher, which then starts the game. Only these
// known files, inside a folder found by the scan, are ever opened.
const rockstarBootstrappers = ['PlayGTAV.exe', 'PlayRDR2.exe', 'PlayRDR.exe', 'PlayGTAIV.exe', 'PlayMaxPayne3.exe', 'LANoire.exe'];

function rockstarBootstrapper(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) return null;
  return rockstarBootstrappers.find(exe => existsSync(path.join(folder, exe))) || null;
}

// Never execute a manifest's command line or open a URL supplied by the renderer.
function launchUrl(game) {
  const { system, appId } = game;
  if (system === 'steam' && /^\d+$/.test(appId)) return 'steam://rungameid/' + appId;
  if (system === 'epic' && /^[\w.-]+$/.test(appId))
    return 'com.epicgames.launcher://apps/' + appId + '?action=launch&silent=true';
  if (system === 'ea' && /^[\w.:-]+$/.test(appId))
    return 'origin2://game/launch?offerIds=' + encodeURIComponent(appId);
  if (system === 'rockstar' && /^[\w.-]+$/.test(appId)) {
    const exe = rockstarBootstrapper(game.file);
    if (exe) return pathToFileURL(path.join(game.file, exe)).href;
  }
  throw new Error('Invalid launcher or game ID. Try rescanning.');
}

async function read(file) {
  try { return (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''); } catch { return ''; }
}
async function files(dir) {
  try { return await fs.readdir(dir); } catch { return []; }
}
async function directory(dir) {
  try { return path.isAbsolute(dir) && (await fs.stat(dir)).isDirectory(); } catch { return false; }
}

function registry(helpersDir) {
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(helpersDir, 'stores.ps1')],
      { windowsHide: true, timeout: 8000 }, (err, stdout) => {
        try { resolve(err ? {} : JSON.parse(stdout)); } catch { resolve({}); }
      });
  });
}

async function locations(helpersDir, config) {
  const reg = await registry(helpersDir);
  return {
    steam: config.steamRoot || reg.steam || path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'),
    epic: path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'),
    ea: [...(reg.ea || []), ...(Array.isArray(config.eaGames) ? config.eaGames : [])],
    eaFolders: [...(reg.eaFolders || []), ...await subfolders(eaRoots())],
    rockstar: reg.rockstar || [],
  };
}

// The EA app's default install folders.
function eaRoots() {
  return [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
    .flatMap(dir => ['EA Games', 'Origin Games'].map(name => path.join(dir, name)));
}
async function subfolders(roots) {
  const out = [];
  for (const root of roots) for (const name of await files(root)) out.push(path.join(root, name));
  return out;
}

// EA's own game list is encrypted, but every EA app and Origin install keeps
// __Installer\installerdata.xml, which names the game and its offer IDs.
async function eaInstall(folder) {
  const xml = await read(path.join(folder, '__Installer', 'installerdata.xml'));
  const offerId = xml.match(/<contentID>\s*([\w.:-]+)\s*<\/contentID>/i)?.[1];
  if (!offerId) return null;
  const title = xml.match(/<gameTitle[^>]*locale="en_US"[^>]*>([^<]+)</i)?.[1] || xml.match(/<gameTitle[^>]*>([^<]+)</i)?.[1];
  const name = (title || path.basename(folder)).replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/[™®]/g, '').trim();
  return { name, folder, offerId };
}

// Extract quoted scalar pairs only. Steam escapes backslashes in library paths.
function pairs(text) {
  return [...text.matchAll(/"([^"\r\n]+)"\s*"((?:\\.|[^"\\])*)"/g)]
    .map(([, key, value]) => [key.toLowerCase(), value.replace(/\\(["\\])/g, '$1')]);
}

async function steamApps(root, transfersOnly = false, watch) {
  const folders = pairs(await read(path.join(root, 'steamapps', 'libraryfolders.vdf')));
  const libraries = new Set([root, ...folders.filter(([k,v]) => (k === 'path' || /^\d+$/.test(k)) && path.isAbsolute(v)).map(([,v]) => v)]);
  const result = new Map();
  for (const dir of libraries) {
    const apps = path.join(dir, 'steamapps');
    const names = (await files(apps)).filter(n => /^appmanifest_\d+\.acf$/i.test(n));
    // Bound file concurrency even on a large library.
    for (let i = 0; i < names.length; i += 16) {
      await Promise.all(names.slice(i, i + 16).map(async filename => {
        const a = Object.fromEntries(pairs(await read(path.join(apps, filename))));
        if (!a.name || filename.toLowerCase() !== 'appmanifest_' + a.appid + '.acf' || a.appid === '228980') return;
        const flags = Number(a.stateflags);
        if (transfersOnly) {
          const transfer = steamTransfer(a, flags);
          if (transfer) result.set(a.appid, transfer);
          else if (flags === 4 && watch?.has('steam-' + a.appid)) {
            result.set(a.appid, { id: 'steam-' + a.appid, name: a.name, phase: 'Installed' });
          }
          return;
        }
        if (!(flags & 4) || !a.installdir || /[\\/:]/.test(a.installdir) || /^\.+$/.test(a.installdir)) return;
        const file = path.join(apps, 'common', a.installdir);
        if (!(await directory(file))) return;
        const cache = path.join(root, 'appcache', 'librarycache');
        const sub = path.join(cache, a.appid);
        const names = await files(sub);
        async function art(stem, ext) {
          const candidates = [path.join(sub, stem + ext), path.join(cache, a.appid + '_' + stem + ext)];
          for (const file of candidates) {
            try { if ((await fs.stat(file)).isFile()) return file; } catch {}
          }
          // Newer Steam clients store language variants under an asset folder.
          if (names.includes(stem)) {
            const folder = path.join(sub, stem);
            const first = (await files(folder)).find(n => /\.(jpg|png|webp)$/i.test(n));
            if (first) return path.join(folder, first);
          }
          return null;
        }
        const [localArt, localHero, localLogo] = await Promise.all([
          art('library_600x900', '.jpg'), art('library_hero', '.jpg'), art('logo', '.png'),
        ]);
        result.set(a.appid, { system: 'steam', appId: a.appid, name: a.name, file, localArt, localLogo, localHero });
      }));
    }
  }
  return [...result.values()];
}

function steamTransfer(a, flags) {
  const phase = flags & 512 ? 'Paused' : flags & 131072 ? 'Verifying' :
    flags & 262144 ? 'Installing' : flags & 524288 ? 'Preallocating' :
    flags & 1048576 ? 'Downloading' : flags & 2097152 ? 'Staging' :
    flags & 4194304 ? 'Committing' : flags & 256 ? 'Updating' : null;
  if (!phase) return null;
  const total = Number(a.bytestodownload);
  const done = Number(a.bytesdownloaded);
  const known = Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(done) && done >= 0 && done <= total;
  return { id: 'steam-' + a.appid, name: a.name, phase, total: known ? total : null, done: known ? done : null };
}

async function scanStores({ steam, epic, ea = [], eaFolders = [], rockstar = [] }) {
  const games = await steamApps(steam);
  for (const item of await files(epic)) {
    if (!/\.item$/i.test(item)) continue;
    let m;
    try { m = JSON.parse(await read(path.join(epic, item))); } catch { continue; }
    if (!m?.LaunchExecutable || m.bIsIncompleteInstall || m.bIsApplication === false || m.bIsDLC || m.bIsExecutable === false) continue;
    games.push({ system: 'epic', appId: m.AppName, name: m.DisplayName, file: m.InstallLocation });
  }
  const key = dir => typeof dir === 'string' ? path.resolve(dir).replace(/[\\/]+$/, '').toLowerCase() : '';
  const eaKnown = new Set(ea.filter(Boolean).map(g => key(g.folder)));
  for (const folder of new Set(eaFolders)) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder) || eaKnown.has(key(folder))) continue;
    const g = await eaInstall(folder);
    if (g) { ea.push(g); eaKnown.add(key(folder)); }
  }
  for (const g of ea) {
    if (g) games.push({ system: 'ea', appId: g.offerId, name: g.name, file: g.folder });
  }
  // A Rockstar title bought on Steam or Epic also registers with Rockstar. Keep the store copy.
  const owned = new Set(games.map(g => key(g.file)));
  for (const g of rockstar) {
    if (!g || owned.has(key(g.folder))) continue;
    const appId = String(g.name || '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
    games.push({ system: 'rockstar', appId, name: g.name, file: g.folder });
  }
  const unique = new Map();
  for (const g of games) {
    if (typeof g.name !== 'string' || !g.name.trim() || typeof g.appId !== 'string' || !(await directory(g.file))) continue;
    try { if (!launchUrl(g)) continue; } catch { continue; }
    const id = g.system + '-' + g.appId.replaceAll(':', '~');
    unique.set(id, { ...g, id, pc: true });
  }
  return [...unique.values()];
}

module.exports = { stores, locations, scanStores, steamApps, launchUrl, eaInstall };
