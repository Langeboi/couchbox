// User profiles. Each profile has its own playtime, favorites and (optionally) saves.
// Layout in userData:
//   profiles/profiles.json              list of profiles (synced to the NAS with everything else)
//   active-profile.json                 who is playing on this PC
//   profiles/<id>/profile.json          playtime + favorites for that profile
//   profiles/<id>/saves/<emulator>/...  that profile's saves (see saves.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JsonFile } = require('./store.cjs');

const COLORS = ['#4d8dff', '#e5484d', '#3dd68c', '#f2c94c', '#b07cff', '#ff8a3d', '#2ec8d6', '#ff6fb5'];

class Profiles {
  constructor(dir) {
    this.dir = dir;
    this.root = path.join(dir, 'profiles');
    fs.mkdirSync(this.root, { recursive: true });
    this.index = new JsonFile(this.root, 'profiles.json', { profiles: [] });
    this.local = new JsonFile(dir, 'active-profile.json', { active: null });
    this.data = new Map();
    if (!this.index.data.profiles.length) this.migrate();
  }

  /** First run with profiles: move the old shared playtime/favorites into "Player 1". */
  migrate() {
    const p = this.create('Player 1');
    this.local.data.active = p.id;
    this.local.flush();
    const d = this.profileData(p.id);
    try { d.data.playtime = JSON.parse(fs.readFileSync(path.join(this.dir, 'playtime.json'), 'utf8')); } catch { /* none */ }
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(this.dir, 'config.json'), 'utf8'));
      d.data.favorites = Object.entries(cfg.gameSettings || {}).filter(([, s]) => s.favorite).map(([id]) => id);
    } catch { /* none */ }
    d.flush();
    this.index.flush();
  }

  list() { return this.index.data.profiles; }
  get activeId() { const a = this.local.data.active; return this.list().some((p) => p.id === a) ? a : this.list()[0]?.id; }
  get active() { return this.list().find((p) => p.id === this.activeId); }
  dirOf(id) { return path.join(this.root, id); }

  profileData(id) {
    if (!this.data.has(id)) this.data.set(id, new JsonFile(this.dirOf(id), 'profile.json', { playtime: {}, favorites: [] }));
    return this.data.get(id);
  }
  /** Re-read a profile's file from disk (after a NAS sync pulled a newer copy). */
  reload(id) { this.data.delete(id); return this.profileData(id); }
  /** After a NAS pull: re-read the profile list and every profile's data. */
  reloadAll() {
    this.index = new JsonFile(this.root, 'profiles.json', { profiles: [] });
    this.data.clear();
  }
  current() { return this.profileData(this.activeId); }

  create(name) {
    const used = new Set(this.list().map((p) => p.color));
    const p = {
      id: crypto.randomBytes(5).toString('hex'),
      name: String(name).trim().slice(0, 24) || 'Player',
      color: COLORS.find((c) => !used.has(c)) || COLORS[this.list().length % COLORS.length],
      createdAt: Date.now(),
    };
    this.index.data.profiles.push(p);
    this.index.save();
    fs.mkdirSync(path.join(this.dirOf(p.id), 'saves'), { recursive: true });
    return p;
  }

  update(id, patch) {
    const p = this.list().find((x) => x.id === id);
    if (!p) return null;
    if (patch.name) p.name = String(patch.name).trim().slice(0, 24) || p.name;
    if (patch.color) p.color = patch.color;
    this.index.save();
    return p;
  }

  /** Removes a profile from the list. Its folder is kept in profiles/_deleted so nothing is lost. */
  remove(id) {
    if (this.list().length <= 1) throw new Error('You need at least one profile.');
    if (id === this.activeId) throw new Error('Switch to another profile before removing this one.');
    this.index.data.profiles = this.list().filter((p) => p.id !== id);
    this.index.save();
    this.data.get(id)?.flush();
    this.data.delete(id);
    const trash = path.join(this.root, '_deleted');
    fs.mkdirSync(trash, { recursive: true });
    try { fs.renameSync(this.dirOf(id), path.join(trash, `${id}-${Date.now()}`)); } catch { /* already gone */ }
  }

  setActive(id) {
    if (!this.list().some((p) => p.id === id)) throw new Error('Unknown profile');
    this.local.data.active = id;
    this.local.save();
  }

  flush() {
    this.index.flush();
    this.local.flush();
    for (const d of this.data.values()) d.flush();
  }
}

module.exports = { Profiles, COLORS };
