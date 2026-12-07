// Per-profile saves.
//
// Each emulator keeps saves in its own folders (memory cards, save states, NAND
// save data). When "separate saves per profile" is on, Couchbox moves those
// folders into profiles/<id>/saves/<emulator>/<name> and leaves a directory
// junction in the original place that points at the active profile. Switching
// profile re-points the junctions, so every emulator sees that player's saves
// without knowing about profiles. Junctions need no admin rights on Windows.
//
// RetroArch doesn't need junctions: its save folders are set per launch.
//
// Safety: the first time a folder is adopted, a copy is kept in
// save-backups/<emulator>-<date>. Nothing is ever deleted; if an emulator
// recreates a real folder where a junction should be, it is moved aside to
// save-backups instead of being overwritten.
const fs = require('fs');
const path = require('path');

const home = () => process.env.USERPROFILE || require('os').homedir();
const appData = () => process.env.APPDATA || path.join(home(), 'AppData', 'Roaming');
const docs = () => path.join(home(), 'Documents');
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const firstExisting = (list) => list.find((p) => exists(p)) || list[list.length - 1];

/**
 * Where each emulator keeps its saves, as a function of its exe path.
 * Returns [{ name, path }]. Portable installs (a marker file next to the exe) are checked first.
 */
const SAVE_DIRS = {
  dolphin: (exe) => {
    const d = path.dirname(exe);
    const user = exists(path.join(d, 'portable.txt')) ? path.join(d, 'User') : firstExisting([path.join(appData(), 'Dolphin Emulator'), path.join(docs(), 'Dolphin Emulator')]);
    return [{ name: 'GC', path: path.join(user, 'GC') }, { name: 'Wii', path: path.join(user, 'Wii') }, { name: 'StateSaves', path: path.join(user, 'StateSaves') }];
  },
  pcsx2: (exe) => {
    const d = path.dirname(exe);
    const base = exists(path.join(d, 'portable.ini')) || exists(path.join(d, 'portable.txt')) ? d : path.join(docs(), 'PCSX2');
    return [{ name: 'memcards', path: path.join(base, 'memcards') }, { name: 'sstates', path: path.join(base, 'sstates') }];
  },
  duckstation: (exe) => {
    const d = path.dirname(exe);
    const base = exists(path.join(d, 'portable.txt')) ? d : firstExisting([path.join(process.env.LOCALAPPDATA || '', 'DuckStation'), path.join(docs(), 'DuckStation')]);
    return [{ name: 'memcards', path: path.join(base, 'memcards') }, { name: 'savestates', path: path.join(base, 'savestates') }];
  },
  ppsspp: (exe) => {
    const d = path.dirname(exe);
    const ms = exists(path.join(d, 'installed.txt')) ? path.join(docs(), 'PPSSPP') : path.join(d, 'memstick');
    return [{ name: 'SAVEDATA', path: path.join(ms, 'PSP', 'SAVEDATA') }, { name: 'PPSSPP_STATE', path: path.join(ms, 'PSP', 'PPSSPP_STATE') }];
  },
  rpcs3: (exe) => [{ name: 'savedata', path: path.join(path.dirname(exe), 'dev_hdd0', 'home', '00000001', 'savedata') }],
  cemu: (exe) => {
    const d = path.dirname(exe);
    const mlc = exists(path.join(d, 'mlc01')) ? path.join(d, 'mlc01') : path.join(appData(), 'Cemu', 'mlc01');
    return [{ name: 'save', path: path.join(mlc, 'usr', 'save') }];
  },
  ryujinx: (exe) => {
    const d = path.dirname(exe);
    const base = exists(path.join(d, 'portable')) ? path.join(d, 'portable') : path.join(appData(), 'Ryujinx');
    return [{ name: 'save', path: path.join(base, 'bis', 'user', 'save') }];
  },
  eden: (exe) => {
    const d = path.dirname(exe);
    const base = exists(path.join(d, 'user')) ? path.join(d, 'user') : path.join(appData(), 'eden');
    return [{ name: 'save', path: path.join(base, 'nand', 'user', 'save') }];
  },
  citron: (exe) => {
    const d = path.dirname(exe);
    const base = exists(path.join(d, 'user')) ? path.join(d, 'user') : path.join(appData(), 'citron');
    return [{ name: 'save', path: path.join(base, 'nand', 'user', 'save') }];
  },
  azahar: (exe) => {
    const d = path.dirname(exe);
    const base = exists(path.join(d, 'user')) ? path.join(d, 'user') : path.join(appData(), 'Azahar');
    return [{ name: 'sdmc', path: path.join(base, 'sdmc') }, { name: 'states', path: path.join(base, 'states') }];
  },
  xenia: (exe) => {
    const d = path.dirname(exe);
    const base = exists(path.join(d, 'portable.txt')) ? d : path.join(docs(), 'Xenia');
    return [{ name: 'content', path: path.join(base, 'content') }];
  },
};

const NOT_SUPPORTED = {
  melonds: 'melonDS keeps saves next to each game file.',
  xemu: 'xemu keeps saves inside its hard disk image.',
};

function isLink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; }
}

function linkTarget(p) {
  try { return path.resolve(path.dirname(p), fs.readlinkSync(p)); } catch { return null; }
}

function dirSize(p, limit) {
  let total = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (total > limit) return;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f); else total += fs.statSync(f).size;
    }
  };
  try { walk(p); } catch { /* ignore */ }
  return total;
}

function moveDir(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(from, to, { recursive: true, preserveTimestamps: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

class SaveManager {
  /** @param {string} dataDir userData @param {import('./profiles.cjs').Profiles} profiles */
  constructor(dataDir, profiles, log = console.log) {
    this.dataDir = dataDir;
    this.profiles = profiles;
    this.backups = path.join(dataDir, 'save-backups');
    this.log = log;
  }

  storeDir(profileId, emuId, name) {
    return path.join(this.profiles.dirOf(profileId), 'saves', emuId, name);
  }

  dirsFor(config, emuId, exe) {
    const custom = config.saveDirs?.[emuId];
    if (custom?.length) return custom.map((p) => ({ name: path.basename(p), path: p }));
    return exe && SAVE_DIRS[emuId] ? SAVE_DIRS[emuId](exe) : [];
  }

  /** RetroArch: extra config lines that put saves and states in the profile's folders. */
  retroarchLines(profileId) {
    const saves = this.storeDir(profileId, 'retroarch', 'saves');
    const states = this.storeDir(profileId, 'retroarch', 'states');
    fs.mkdirSync(saves, { recursive: true });
    fs.mkdirSync(states, { recursive: true });
    const q = (p) => p.replace(/\\/g, '/');
    return `savefile_directory = "${q(saves)}"\nsavestate_directory = "${q(states)}"\n`;
  }

  /**
   * Make one emulator's save folders point at the given profile.
   * Called before every launch and when switching profile.
   */
  link(config, emuId, exe, profileId) {
    const results = [];
    for (const d of this.dirsFor(config, emuId, exe)) {
      const store = this.storeDir(profileId, emuId, d.name);
      try {
        if (isLink(d.path)) {
          if (path.resolve(linkTarget(d.path) || '') === path.resolve(store)) { results.push({ ...d, state: 'linked' }); continue; }
          fs.mkdirSync(store, { recursive: true });
          fs.unlinkSync(d.path); // removes only the junction, never its contents
        } else if (exists(d.path)) {
          // A real folder: adopt it. If this profile has nothing yet, these become its saves.
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
          const storeEmpty = !exists(store) || fs.readdirSync(store).length === 0;
          if (dirSize(d.path, 2e9) < 2e9) {
            fs.cpSync(d.path, path.join(this.backups, `${emuId}-${d.name}-${stamp}`), { recursive: true, preserveTimestamps: true });
          }
          if (storeEmpty) {
            if (exists(store)) fs.rmdirSync(store);
            moveDir(d.path, store);
          } else {
            moveDir(d.path, path.join(this.backups, `${emuId}-${d.name}-${stamp}-unlinked`));
          }
        } else {
          fs.mkdirSync(store, { recursive: true });
          fs.mkdirSync(path.dirname(d.path), { recursive: true });
        }
        fs.mkdirSync(store, { recursive: true });
        fs.symlinkSync(store, d.path, 'junction');
        results.push({ ...d, state: 'linked' });
      } catch (e) {
        this.log(`[saves] ${emuId} ${d.path}: ${e.message}`);
        results.push({ ...d, state: 'error', error: e.message });
      }
    }
    return results;
  }

  linkAll(config, emulators, profileId) {
    const out = {};
    for (const e of emulators) if (e.path && SAVE_DIRS[e.id]) out[e.id] = this.link(config, e.id, e.path, profileId);
    return out;
  }

  /** Turn per-profile saves off: replace each junction with a real copy of the active profile's saves. */
  unlinkAll(config, emulators, profileId) {
    for (const e of emulators) {
      if (!e.path || !SAVE_DIRS[e.id]) continue;
      for (const d of this.dirsFor(config, e.id, e.path)) {
        if (!isLink(d.path)) continue;
        try {
          fs.unlinkSync(d.path);
          const store = this.storeDir(profileId, e.id, d.name);
          if (exists(store)) fs.cpSync(store, d.path, { recursive: true, preserveTimestamps: true });
          else fs.mkdirSync(d.path, { recursive: true });
        } catch (err) { this.log(`[saves] unlink ${d.path}: ${err.message}`); }
      }
    }
  }

  /** For Settings: where each installed emulator's saves are and whether they're per profile. */
  status(config, emulators) {
    return emulators.filter((e) => e.path).map((e) => {
      if (e.id === 'retroarch') return { id: e.id, name: e.name, supported: true, dirs: [{ name: 'saves + states', path: 'Set per launch', state: 'linked' }] };
      if (NOT_SUPPORTED[e.id]) return { id: e.id, name: e.name, supported: false, note: NOT_SUPPORTED[e.id], dirs: [] };
      const dirs = this.dirsFor(config, e.id, e.path).map((d) => ({ ...d, state: isLink(d.path) ? 'linked' : exists(d.path) ? 'shared' : 'missing' }));
      return { id: e.id, name: e.name, supported: dirs.length > 0, dirs };
    });
  }
}

module.exports = { SaveManager, SAVE_DIRS };
