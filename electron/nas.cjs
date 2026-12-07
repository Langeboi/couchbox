// Two-way save sync with a NAS (or any network / external folder).
//
// Mirrors userData/profiles (each profile's playtime, favorites and saves) to
// <NAS folder>/profiles. Rules, chosen to never lose a save:
//  - A file that exists on one side only is copied to the other.
//  - If both sides have it, the newer one wins (2 s tolerance for SMB clocks).
//  - Before a file is overwritten, the old copy goes to .versions/<path>/<time>
//    on that side; the last 5 versions of each file are kept.
//  - Deletions are never propagated.
const fs = require('fs');
const path = require('path');

const SKIP = new Set(['.versions', '_deleted', 'desktop.ini', 'Thumbs.db']);
const KEEP_VERSIONS = 5;

const fsp = fs.promises;

// All file work is async so a slow NAS never freezes Couchbox.
async function walk(root, rel = '', out = new Map()) {
  let entries;
  try { entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name.endsWith('.tmp')) continue;
    const r = rel ? path.join(rel, e.name) : e.name;
    const st = await fsp.stat(path.join(root, r)).catch(() => null);
    if (!st) continue;
    if (st.isDirectory()) await walk(root, r, out);
    else out.set(r, { mtime: st.mtimeMs, size: st.size });
  }
  return out;
}

async function keepVersion(root, rel) {
  const src = path.join(root, rel);
  const vdir = path.join(root, '.versions', rel);
  await fsp.mkdir(vdir, { recursive: true });
  const st = await fsp.stat(src);
  await fsp.copyFile(src, path.join(vdir, String(Math.round(st.mtimeMs))));
  const old = (await fsp.readdir(vdir)).sort((a, b) => Number(b) - Number(a)).slice(KEEP_VERSIONS);
  for (const f of old) await fsp.rm(path.join(vdir, f), { force: true });
}

async function copy(fromRoot, toRoot, rel, mtime) {
  const dst = path.join(toRoot, rel);
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  if (fs.existsSync(dst)) await keepVersion(toRoot, rel);
  const tmp = dst + '.cbsync.tmp';
  await fsp.copyFile(path.join(fromRoot, rel), tmp);
  await fsp.rename(tmp, dst);
  const t = new Date(mtime);
  await fsp.utimes(dst, t, t);
}

/**
 * @returns {Promise<{ pushed:number, pulled:number, pulledPaths:string[] }>}
 */
async function syncDirs(local, remote) {
  await fsp.mkdir(remote, { recursive: true });
  const L = await walk(local);
  const R = await walk(remote);
  let pushed = 0;
  const pulledPaths = [];
  for (const [rel, l] of L) {
    const r = R.get(rel);
    if (!r || (l.mtime - r.mtime > 2000)) { await copy(local, remote, rel, l.mtime); pushed++; }
  }
  for (const [rel, r] of R) {
    const l = L.get(rel);
    if (!l || (r.mtime - l.mtime > 2000)) { await copy(remote, local, rel, r.mtime); pulledPaths.push(rel); }
  }
  return { pushed, pulled: pulledPaths.length, pulledPaths };
}

class NasSync {
  constructor(profilesRoot, log = console.log) {
    this.local = profilesRoot;
    this.log = log;
    this.status = { state: 'off', lastSync: null, error: null, pushed: 0, pulled: 0 };
    this.running = null;
  }

  /** Sync now. Resolves with the new status. Never throws. */
  sync(config) {
    const nas = config.nas || {};
    if (!nas.enabled || !nas.path) { this.status = { ...this.status, state: 'off' }; return Promise.resolve(this.status); }
    if (this.running) return this.running;
    this.status = { ...this.status, state: 'syncing', error: null };
    this.running = (async () => {
      try {
        await fsp.access(nas.path).catch(() => { throw new Error(`Can't reach ${nas.path}`); });
        const r = await syncDirs(this.local, path.join(nas.path, 'profiles'));
        this.status = { state: 'ok', lastSync: Date.now(), error: null, pushed: r.pushed, pulled: r.pulled, pulledPaths: r.pulledPaths };
      } catch (e) {
        this.log(`[nas] ${e.message}`);
        this.status = { ...this.status, state: 'offline', error: e.message };
      }
      this.running = null;
      return this.status;
    })();
    return this.running;
  }
}

module.exports = { NasSync, syncDirs };
