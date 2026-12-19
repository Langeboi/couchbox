// Walks the ROM folders and builds the game list.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SYSTEMS } = require('./emulators.cjs');

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp'];

function gameId(system, file) {
  return crypto.createHash('sha1').update(system + '|' + file.toLowerCase()).digest('hex').slice(0, 16);
}

/** "Super Mario Sunshine (USA) [!].rvz" -> "Super Mario Sunshine" */
function cleanName(name) {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/\s*[\[(][^\])]*[\])]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function walk(dir, depth, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) walk(p, depth - 1, out); }
    else out.push(p);
  }
  return out;
}

function findLocalArt(file, suffix = '') {
  const stem = file.replace(/\.[^.\\/]+$/, '');
  for (const ext of IMAGE_EXT) if (fs.existsSync(stem + suffix + ext)) return stem + suffix + ext;
  return null;
}

/** PS3 games are folders with PS3_GAME/USRDIR/EBOOT.BIN (disc) or USRDIR/EBOOT.BIN (PSN). */
function scanPs3(dir) {
  const games = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return games; }
  for (const e of entries) {
    const base = path.join(dir, e.name);
    if (!e.isDirectory()) {
      if (/\.iso$/i.test(e.name)) games.push({ file: base, name: cleanName(e.name) });
      continue;
    }
    for (const eboot of [path.join(base, 'PS3_GAME', 'USRDIR', 'EBOOT.BIN'), path.join(base, 'USRDIR', 'EBOOT.BIN')]) {
      if (fs.existsSync(eboot)) { games.push({ file: eboot, name: cleanName(e.name), art: findLocalArt(base) }); break; }
    }
  }
  return games;
}

function scanSystem(sys, folder) {
  if (!folder || !fs.existsSync(folder)) return [];
  if (sys.id === 'ps3') return scanPs3(folder);

  const files = walk(folder, 2, []);
  const exts = new Set(sys.ext.map((x) => '.' + x));
  const lower = new Set(files.map((f) => f.toLowerCase()));
  const m3uDirs = new Set(files.filter((f) => /\.m3u$/i.test(f)).map((f) => path.dirname(f).toLowerCase()));
  const games = [];
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!exts.has(ext)) continue;
    const stem = file.slice(0, -ext.length).toLowerCase();
    // Multi-file discs: prefer the .m3u / .cue over individual tracks.
    if (ext !== '.m3u' && sys.ext.includes('m3u') && m3uDirs.has(path.dirname(file).toLowerCase())) continue;
    if ((ext === '.bin' || ext === '.iso') && (lower.has(stem + '.cue') || lower.has(stem + '.gdi'))) continue;
    // Wii U loadiine format: <Game>/code/<x>.rpx
    let name = cleanName(path.basename(file));
    if (ext === '.rpx') name = cleanName(path.basename(path.dirname(path.dirname(file))));
    games.push({ file, name, art: findLocalArt(file) });
  }
  return games;
}

/**
 * @param {object} config
 * @returns {{ id:string, system:string, name:string, file:string, localArt:string|null }[]}
 */
function scanLibrary(config) {
  const all = [];
  for (const sys of SYSTEMS) {
    const folder = config.systems?.[sys.id]?.folder || path.join(config.romRoot, sys.id);
    for (const g of scanSystem(sys, folder)) {
      all.push({ id: gameId(sys.id, g.file), system: sys.id, name: g.name, file: g.file, localArt: g.art || null,
        localLogo: findLocalArt(g.file, '.logo'),
        localHero: findLocalArt(g.file, '.hero') });
    }
  }
  all.sort((a, b) => a.name.localeCompare(b.name));
  return all;
}

module.exports = { scanLibrary, cleanName };
