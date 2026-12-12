// Tiny JSON-file store kept in Electron's userData folder.
const fs = require('fs');
const path = require('path');

class JsonFile {
  constructor(dir, name, defaults) {
    this.file = path.join(dir, name);
    this.defaults = defaults;
    this.timer = null;
    try {
      this.data = { ...structuredClone(defaults), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {
      this.data = structuredClone(defaults);
    }
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }
  flush() {
    clearTimeout(this.timer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

const DEFAULT_CONFIG = {
  // Where emulators are installed. Each emulator is auto-detected inside it.
  emulatorRoot: 'C:\\Emulators',
  // Where games live. One subfolder per system id (ps2, gc, snes, ...).
  romRoot: 'C:\\ROMs',
  // Optional overrides, keyed by emulator id: { path, args }
  emulators: {},
  // Optional overrides, keyed by system id: { folder, emulator, core }
  systems: {},
  retroarchCores: '',
  igdb: { clientId: '', clientSecret: '' },
  startOnLogin: false,
  quitComboMs: 1500,
  // Quick Resume: keep up to this many games suspended in memory.
  quickResume: true,
  quickResumeSlots: 3,
  // Profiles: keep each profile's saves apart (used once there are 2+ profiles or NAS sync is on).
  separateSaves: true,
  askProfileOnStart: true,
  // Optional overrides for where an emulator keeps saves, keyed by emulator id: [paths]
  saveDirs: {},
  // Save sync with a NAS or any shared folder, e.g. \\nas\games\couchbox
  nas: { enabled: false, path: '' },
  // PC stores whose installed games are added to the library.
  pcStores: { steam: true, epic: true, ea: true, rockstar: true },
  // Per-game settings keyed by game id: { scale, displayMode, extraArgs, emulator, favorite, resumeFromSave }
  gameSettings: {},
};

module.exports = { JsonFile, DEFAULT_CONFIG };
