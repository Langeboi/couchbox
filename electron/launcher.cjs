// Resolves emulators, builds command lines, and runs games with Quick Resume.
//
// Quick Resume works on two levels:
//  1. In memory (every emulator): "Home" freezes the emulator's process tree and
//     minimizes it. Resuming unfreezes it and brings it back, instantly. Several
//     games can be suspended at once, like a console.
//  2. On disk (RetroArch, DuckStation): when a game is closed normally the emulator
//     writes a resume state, and the next launch continues from it, even after a reboot.
const fs = require('fs');
const { modeFor } = require('./displays.cjs');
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
  constructor({ helpersDir, dataDir, onExit, onChange, beforeLaunch, onCover, target }) {
    this.target = target;
    this.onCover = onCover || (() => {});
    this.beforeLaunch = beforeLaunch;
    this.displayScript = path.join(helpersDir, 'display.ps1');
    this.procScript = path.join(helpersDir, 'proc.ps1');
    this.dataDir = dataDir;
    this.onExit = onExit;
    this.onChange = onChange;
    /** @type {Map<string, {child:any, game:any, state:'running'|'suspended'|'closing', startedAt:number, playedMs:number, activeSince:number|null, suspendedAt:number|null, device:string|null, displaySettings:any, emulator:string}>} */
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
    }));
  }

  active() {
    return [...this.sessions.values()].find((s) => s.state === 'running') || null;
  }

  displayModes() {
    if (!this.win32) return Promise.resolve([{ width: 3840, height: 2160, hz: 60 }, { width: 2560, height: 1440, hz: 60 }]);
    return runHelper(this.displayScript, ['list', this.target().point]).then(r => Array.isArray(r) ? r : []);
  }

  async applyMode(settings) {
    if (!this.win32) return null;
    const target = this.target();
    const mode = modeFor(settings, target);
    if (!mode) return null; // Native desktop mode. Do not switch resolution or refresh.
    const result = await runHelper(this.displayScript, ['set', target.point, mode.width, mode.height, mode.hz]);
    return result?.ok ? result.device : null;
  }

  async resetMode(session) {
    const device = session.device;
    session.device = null;
    if (device) await runHelper(this.displayScript, ['reset', device]);
  }

  /** Start a game, or resume it if it is already suspended. */
  async launch(config, game, profileId = null) {
    const existing = this.sessions.get(game.id);
    if (existing) {
      if (existing.state === 'suspended') {
        existing.displaySettings = config.gameSettings?.[game.id];
        return this.resume(game.id);
      }
      return { gameId: game.id, resumed: true };
    }
    // Only one game runs at a time: put the current one to sleep first.
    const act = this.active();
    if (act) await (config.quickResume === false ? this.close(act.game.id) : this.suspend(act.game.id));
    // Keep at most N games in memory; close the oldest suspended one gracefully.
    const max = Math.max(1, config.quickResumeSlots || 3);
    const suspended = [...this.sessions.values()].filter((s) => s.state === 'suspended').sort((a, b) => a.suspendedAt - b.suspendedAt);
    while (suspended.length >= max) await this.close(suspended.shift().game.id);

    const cmd = buildCommand(config, game, this.dataDir, this.beforeLaunch);
    const displaySettings = config.gameSettings?.[game.id];
    const device = await this.applyMode(displaySettings);
    const child = spawn(cmd.exe, cmd.args, { cwd: cmd.cwd, detached: false, windowsHide: false, stdio: 'ignore' });
    const now = Date.now();
    const s = { child, game, state: 'running', startedAt: now, playedMs: 0, activeSince: now, suspendedAt: null, device, displaySettings, emulator: cmd.emulator, profileId };
    this.sessions.set(game.id, s);
    const finish = async (error) => {
      if (this.sessions.get(game.id) !== s) return;
      this.sessions.delete(game.id);
      if (s.activeSince) s.playedMs += Date.now() - s.activeSince;
      if (s.device) await this.resetMode(s);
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
      if (this.sessions.get(game.id) !== s || s.interrupted || s.state !== 'running') return;
      this.onCover({ phase: 'ready', gameId: game.id });
      if (this.win32) await runHelper(this.procScript, ['front', child.pid]);
    })();
    return { gameId: game.id, startedAt: now, command: [cmd.exe, ...cmd.args] };
  }

  /** Freeze the running game and hand the screen back to Couchbox. */
  async suspend(gameId) {
    const s = this.sessions.get(gameId);
    if (!s || s.state !== 'running') return false;
    if (s.activeSince) { s.playedMs += Date.now() - s.activeSince; s.activeSince = null; }
    s.state = 'suspended';
    s.interrupted = true;
    s.suspendedAt = Date.now();
    this.onChange();
    if (this.win32) await runHelper(this.procScript, ['suspend', s.child.pid]);
    else s.child.kill('SIGSTOP');
    if (s.device) await this.resetMode(s);
    return true;
  }

  async resume(gameId) {
    const s = this.sessions.get(gameId);
    if (!s || s.state !== 'suspended') return null;
    const act = this.active();
    if (act && act !== s) await this.suspend(act.game.id);
    s.device = await this.applyMode(s.displaySettings);
    if (this.sessions.get(gameId) !== s || s.state !== 'suspended') { await this.resetMode(s); return null; }
    s.state = 'running';
    s.activeSince = Date.now();
    s.suspendedAt = null;
    this.onCover({ phase: 'resuming', gameId });
    if (this.win32) await runHelper(this.procScript, ['resume', s.child.pid]);
    else s.child.kill('SIGCONT');
    if (this.sessions.get(gameId) !== s || s.state !== 'running') return null;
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
    if (this.win32) await runHelper(this.procScript, ['close', s.child.pid, 12]);
    else { s.child.kill('SIGCONT'); s.child.kill('SIGTERM'); }
  }

  async closeAll() {
    await Promise.all([...this.sessions.keys()].map((id) => this.close(id)));
  }
}

module.exports = { Launcher, emulatorStatus, buildCommand, systemDef };
