// Resolves emulators, builds command lines, and runs games with Quick Resume.
//
// Quick Resume works on two levels:
//  1. In memory (every emulator): "Home" freezes the emulator's process tree and
//     minimizes it. Resuming unfreezes it and brings it back, instantly. Several
//     games can be suspended at once, like a console.
//  2. On disk (RetroArch, DuckStation): when a game is closed normally the emulator
//     writes a resume state, and the next launch continues from it, even after a reboot.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { EMULATORS, SYSTEMS } = require('./emulators.cjs');

const EXTRA_ROOTS = () => [
  'C:\\',
  process.env.ProgramFiles,
  process.env['ProgramFiles(x86)'],
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
].filter(Boolean);

function systemDef(config, sysId) {
  const base = SYSTEMS.find((s) => s.id === sysId);
  return { ...base, ...(config.systems?.[sysId] || {}) };
}

function emulatorDef(config, emuId) {
  const base = EMULATORS[emuId];
  const o = config.emulators?.[emuId] || {};
  return { ...base, ...o, args: o.args?.length ? o.args : base.args };
}

/** Returns the emulator exe path, or null if it isn't installed. */
function resolveEmulator(config, emuId) {
  const def = emulatorDef(config, emuId);
  if (def.path) return fs.existsSync(def.path) ? def.path : null;
  for (const root of [config.emulatorRoot, ...EXTRA_ROOTS()]) {
    if (!root) continue;
    for (const rel of def.exe) {
      const p = path.join(root, rel);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

function emulatorStatus(config) {
  return Object.keys(EMULATORS).map((id) => ({
    id,
    name: EMULATORS[id].name,
    path: resolveEmulator(config, id),
    notes: EMULATORS[id].notes || null,
    supportsScale: !!EMULATORS[id].scaleArgs,
    savesOnClose: !!EMULATORS[id].savesOnClose,
  }));
}

/** RetroArch reads these extra settings so it saves on close and reloads on launch. */
function retroarchAutostateCfg(dataDir, load, extra = '') {
  const tag = extra ? require('crypto').createHash('sha1').update(extra).digest('hex').slice(0, 8) : 'shared';
  const file = path.join(dataDir, `retroarch-${load ? 'resume' : 'save-only'}-${tag}.cfg`);
  const body = `savestate_auto_save = "true"\nsavestate_auto_load = "${load}"\n${extra}`;
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== body) fs.writeFileSync(file, body);
  return file;
}

function buildCommand(config, game, dataDir, beforeLaunch) {
  const sys = systemDef(config, game.system);
  const settings = config.gameSettings?.[game.id] || {};
  const emuId = settings.emulator || sys.emulator;
  const exe = resolveEmulator(config, emuId);
  if (!exe) throw new Error(`${EMULATORS[emuId]?.name || emuId} is not installed. Set its path in Settings.`);
  const def = emulatorDef(config, emuId);
  const resume = settings.resumeFromSave !== false && config.quickResume !== false;
  const extraCfg = beforeLaunch ? beforeLaunch(emuId, exe) || '' : '';

  let core = '';
  if (emuId === 'retroarch') {
    const coresDir = config.retroarchCores || path.join(path.dirname(exe), 'cores');
    core = path.join(coresDir, sys.core || '');
    if (!fs.existsSync(core)) throw new Error(`RetroArch core ${sys.core} is missing. Install it from RetroArch's Online Updater.`);
  }

  const vars = {
    rom: game.file,
    core,
    romdir: path.dirname(game.file),
    scale: String(settings.scale || 1),
    autostate: emuId === 'retroarch' ? retroarchAutostateCfg(dataDir, resume, extraCfg) : '',
  };
  const fill = (a) => a.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  // Drop "--flag {placeholder}" pairs whose placeholder is empty.
  let args = [];
  def.args.forEach((a, i) => {
    const v = fill(a);
    if (v === '' && a.includes('{')) { if (args.length && def.args[i - 1]?.startsWith('-')) args.pop(); return; }
    args.push(v);
  });
  const insert = (extra) => {
    const at = args.findIndex((a) => a === game.file || a === '-e' || a === '--');
    args = at >= 0 ? [...args.slice(0, at), ...extra, ...args.slice(at)] : [...extra, ...args];
  };
  if (settings.scale && settings.scale > 1 && def.scaleArgs) insert(def.scaleArgs.map(fill));
  if (resume && def.resumeArgs) insert(def.resumeArgs.map(fill));
  if (settings.extraArgs) {
    const extra = settings.extraArgs.match(/"[^"]*"|\S+/g)?.map((s) => s.replace(/^"|"$/g, '')) || [];
    args = [...extra, ...args];
  }
  return { exe, args, cwd: path.dirname(exe), emulator: emuId };
}

const PC_START_TIMEOUT_S = 180;
const STORE_NAMES = { steam: 'Steam', epic: 'the Epic Games Launcher', ea: 'the EA app', rockstar: 'the Rockstar Games Launcher' };

/** Hands a store link (steam://, com.epicgames.launcher://, origin2://) to Windows. */
function defaultOpenUrl(url) {
  if (process.platform === 'win32') return spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' });
  return spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
}

function runHelper(script, args) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args.map(String)], { windowsHide: true, timeout: 30000 }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(stdout.trim().split('\n').pop() || 'null')); } catch { resolve(null); }
    });
  });
}

class Launcher {
  /**
   * @param {{ helpersDir:string, dataDir:string, onExit:Function, onChange:Function, beforeLaunch?:Function }} opts
   */
  constructor({ helpersDir, dataDir, onExit, onChange, beforeLaunch, onCover, openUrl }) {
    this.onCover = onCover || (() => {});
    this.openUrl = openUrl || defaultOpenUrl;
    this.beforeLaunch = beforeLaunch;
    this.displayScript = path.join(helpersDir, 'display.ps1');
    this.procScript = path.join(helpersDir, 'proc.ps1');
    this.dataDir = dataDir;
    this.onExit = onExit;
    this.onChange = onChange;
    /** @type {Map<string, {child:any, game:any, state:'running'|'suspended'|'closing', startedAt:number, playedMs:number, activeSince:number|null, suspendedAt:number|null, displayMode:any, emulator:string}>} */
    this.sessions = new Map();
    this.win32 = process.platform === 'win32';
  }

  /** Sessions as plain data for the UI. */
  list() {
    return [...this.sessions.values()].map((s) => ({
      gameId: s.game.id,
      state: s.state,
      startedAt: s.startedAt,
      suspendedAt: s.suspendedAt,
      playedMs: s.playedMs + (s.activeSince ? Date.now() - s.activeSince : 0),
      emulator: s.emulator,
      pc: !!s.pc,
      waiting: !!s.pc && !s.pids.length,
    }));
  }

  active() {
    return [...this.sessions.values()].find((s) => s.state === 'running') || null;
  }

  displayModes() {
    if (!this.win32) return Promise.resolve([{ width: 3840, height: 2160, hz: 60 }, { width: 1920, height: 1080, hz: 60 }, { width: 1280, height: 720, hz: 60 }]);
    return runHelper(this.displayScript, ['list']).then((r) => (Array.isArray(r) ? r : r ? [r] : []));
  }

  async setDisplay(mode) {
    if (!this.win32) return;
    if (mode) await runHelper(this.displayScript, ['set', mode.width, mode.height, mode.hz]);
    else await runHelper(this.displayScript, ['reset']);
  }

  /** Start a game, or resume it if it is already suspended. */
  async launch(config, game, profileId = null) {
    const existing = this.sessions.get(game.id);
    if (existing) {
      if (existing.state === 'suspended') return this.resume(game.id);
      return { gameId: game.id, resumed: true };
    }
    // Only one game runs at a time: put the current one to sleep first.
    const act = this.active();
    if (act) await (config.quickResume === false ? this.close(act.game.id) : this.suspend(act.game.id));
    // Keep at most N games in memory; close the oldest suspended one gracefully.
    const max = Math.max(1, config.quickResumeSlots || 3);
    const suspended = [...this.sessions.values()].filter((s) => s.state === 'suspended').sort((a, b) => a.suspendedAt - b.suspendedAt);
    while (suspended.length >= max) await this.close(suspended.shift().game.id);

    if (game.launch) return this.launchPc(config, game, profileId);
    const cmd = buildCommand(config, game, this.dataDir, this.beforeLaunch);
    const mode = config.gameSettings?.[game.id]?.displayMode || null;
    if (mode) await this.setDisplay(mode);
    const child = spawn(cmd.exe, cmd.args, { cwd: cmd.cwd, detached: false, windowsHide: false, stdio: 'ignore' });
    const now = Date.now();
    const s = { child, game, state: 'running', startedAt: now, playedMs: 0, activeSince: now, suspendedAt: null, displayMode: mode, emulator: cmd.emulator, profileId };
    this.sessions.set(game.id, s);
    const finish = async (error) => {
      if (this.sessions.get(game.id) !== s) return;
      this.sessions.delete(game.id);
      if (s.activeSince) s.playedMs += Date.now() - s.activeSince;
      if (s.displayMode && !this.active()) await this.setDisplay(null);
      this.onExit({ game, playedMs: s.playedMs, startedAt: s.startedAt, endedAt: Date.now(), error, profileId: s.profileId });
      this.onChange();
    };
    child.on('exit', () => finish(null));
    child.on('error', (e) => finish(e.message));
    this.onChange();
    // Keep Couchbox's loading screen on top until the game is up and full screen,
    // so the emulator's own window and menus are never seen.
    this.onCover({ phase: 'starting', gameId: game.id });
    (async () => {
      if (this.win32) await runHelper(this.procScript, ['waitgame', child.pid, 25]);
      else await new Promise((r) => setTimeout(r, 1500));
      if (this.sessions.get(game.id) !== s) return; // exited while starting
      this.onCover({ phase: 'ready', gameId: game.id });
      if (this.win32) await runHelper(this.procScript, ['front', child.pid]);
    })();
    return { gameId: game.id, startedAt: now, command: [cmd.exe, ...cmd.args] };
  }

  /**
   * PC store games are started through their store (Steam, Epic, EA app, Rockstar) so
   * sign-in, DRM, updates and cloud saves keep working. The store starts the game as its
   * own process, so a watcher looks for processes running from the game's install folder
   * and the session lasts as long as they do.
   */
  async launchPc(config, game, profileId) {
    const l = game.launch;
    const mode = config.gameSettings?.[game.id]?.displayMode || null;
    if (mode) await this.setDisplay(mode);
    const now = Date.now();
    const s = { child: null, game, state: 'running', startedAt: now, playedMs: 0, activeSince: now, suspendedAt: null, displayMode: mode, emulator: game.store, profileId, pc: true, pids: [] };
    this.sessions.set(game.id, s);
    this.onCover({ phase: 'starting', gameId: game.id, pc: true });

    let started;
    if (l.type === 'url') started = this.openUrl(l.url);
    else started = spawn(l.exe, l.args || [], { cwd: l.cwd || path.dirname(l.exe), detached: true, stdio: 'ignore', windowsHide: false });

    let watcher;
    if (this.win32) {
      if (started?.unref) { started.on('error', () => {}); started.unref(); }
      watcher = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.procScript, 'watchdir', game.installDir, PC_START_TIMEOUT_S], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      let buf = '';
      watcher.stdout.on('data', (chunk) => {
        buf += chunk.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          try { const m = JSON.parse(line); if (Array.isArray(m.pids)) { const first = !s.pids.length; s.pids = m.pids; if (first) this.pcReady(s); } } catch {}
        }
      });
    } else {
      // Elsewhere (development) the started process is the game.
      watcher = started && started.pid ? started : spawn(process.execPath, ['-e', '0']);
      if (watcher.pid) { s.pids = [watcher.pid]; setTimeout(() => this.pcReady(s), 1500); }
    }
    s.child = watcher;
    const finish = async (error) => {
      if (this.sessions.get(game.id) !== s) return;
      this.sessions.delete(game.id);
      if (s.activeSince) s.playedMs += Date.now() - s.activeSince;
      if (s.displayMode && !this.active()) await this.setDisplay(null);
      this.onExit({ game, playedMs: s.pids.length ? s.playedMs : 0, startedAt: s.startedAt, endedAt: Date.now(), error, profileId: s.profileId });
      this.onChange();
    };
    watcher.on('exit', (code) => finish(code === 2 && !s.cancelled ? `${game.name} didn't start. Check ${STORE_NAMES[game.store] || 'its launcher'} on the desktop.` : null));
    watcher.on('error', (e) => finish(e.message));
    this.onChange();
    return { gameId: game.id, startedAt: now, command: l.type === 'url' ? [l.url] : [l.exe, ...(l.args || [])] };
  }

  /** The game's process is up: wait for its window, then step aside. */
  async pcReady(s) {
    this.onChange();
    if (this.win32) await runHelper(this.procScript, ['waitgame', s.pids.join(','), 40]);
    if (this.sessions.get(s.game.id) !== s || s.state !== 'running') return;
    // Time spent waiting on the store (updates, sign-in) doesn't count as play time.
    s.activeSince = Date.now();
    this.onCover({ phase: 'ready', gameId: s.game.id });
    if (this.win32) await runHelper(this.procScript, ['front', s.pids.join(',')]);
  }

  /** Freeze the running game and hand the screen back to Couchbox. */
  async suspend(gameId) {
    const s = this.sessions.get(gameId);
    if (!s || s.state !== 'running') return false;
    if (s.activeSince) { s.playedMs += Date.now() - s.activeSince; s.activeSince = null; }
    s.state = 'suspended';
    s.suspendedAt = Date.now();
    this.onChange();
    if (s.pc) {
      // PC games keep running (online games and anti-cheat don't like being frozen); just step back.
      if (this.win32 && s.pids.length) await runHelper(this.procScript, ['minimize', s.pids.join(',')]);
      if (s.displayMode) await this.setDisplay(null);
      return true;
    }
    if (this.win32) await runHelper(this.procScript, ['suspend', s.child.pid]);
    else s.child.kill('SIGSTOP');
    if (s.displayMode) await this.setDisplay(null);
    return true;
  }

  async resume(gameId) {
    const s = this.sessions.get(gameId);
    if (!s || s.state !== 'suspended') return null;
    const act = this.active();
    if (act && act !== s) await this.suspend(act.game.id);
    if (s.displayMode) await this.setDisplay(s.displayMode);
    s.state = 'running';
    s.activeSince = Date.now();
    s.suspendedAt = null;
    this.onCover({ phase: 'resuming', gameId });
    if (s.pc) { if (this.win32 && s.pids.length) await runHelper(this.procScript, ['front', s.pids.join(',')]); }
    else if (this.win32) await runHelper(this.procScript, ['resume', s.child.pid]);
    else s.child.kill('SIGCONT');
    this.onCover({ phase: 'ready', gameId });
    this.onChange();
    return { gameId, resumed: true };
  }

  /** Close a game the polite way so emulators can write their resume state. */
  async close(gameId) {
    const s = this.sessions.get(gameId);
    if (!s) return;
    if (s.activeSince) { s.playedMs += Date.now() - s.activeSince; s.activeSince = null; }
    s.state = 'closing';
    this.onChange();
    this.onCover({ phase: 'closing', gameId });
    if (s.pc) {
      s.cancelled = true;
      if (this.win32 && s.pids.length) await runHelper(this.procScript, ['close', s.pids.join(','), 15]);
      // Stop the watcher (or, if the game never started, stop waiting for it).
      s.child?.kill();
      return;
    }
    if (this.win32) await runHelper(this.procScript, ['close', s.child.pid, 12]);
    else { s.child.kill('SIGCONT'); s.child.kill('SIGTERM'); }
  }

  async closeAll() {
    await Promise.all([...this.sessions.keys()].map((id) => this.close(id)));
  }
}

module.exports = { Launcher, emulatorStatus, buildCommand, systemDef };
