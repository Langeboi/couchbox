// Resolves emulators, builds command lines, and runs games.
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
  return Object.keys(EMULATORS).map((id) => ({ id, name: EMULATORS[id].name, path: resolveEmulator(config, id), notes: EMULATORS[id].notes || null, supportsScale: !!EMULATORS[id].scaleArgs }));
}

function buildCommand(config, game) {
  const sys = systemDef(config, game.system);
  const settings = config.gameSettings?.[game.id] || {};
  const emuId = settings.emulator || sys.emulator;
  const exe = resolveEmulator(config, emuId);
  if (!exe) throw new Error(`${EMULATORS[emuId]?.name || emuId} is not installed. Set its path in Settings.`);
  const def = emulatorDef(config, emuId);

  let core = '';
  if (emuId === 'retroarch') {
    const coresDir = config.retroarchCores || path.join(path.dirname(exe), 'cores');
    core = path.join(coresDir, sys.core || '');
    if (!fs.existsSync(core)) throw new Error(`RetroArch core ${sys.core} is missing. Install it from RetroArch's Online Updater.`);
  }

  const vars = { rom: game.file, core, romdir: path.dirname(game.file), scale: String(settings.scale || 1) };
  const fill = (a) => a.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  let args = def.args.map(fill);
  if (settings.scale && settings.scale > 1 && def.scaleArgs) {
    // Put scale overrides before the rom/exec arguments so the emulator sees them.
    const romIdx = args.findIndex((a, i) => a === game.file || def.args[i] === '-e');
    const extra = def.scaleArgs.map(fill);
    args = romIdx > 0 ? [...args.slice(0, romIdx), ...extra, ...args.slice(romIdx)] : [...extra, ...args];
  }
  if (settings.extraArgs) {
    const extra = settings.extraArgs.match(/"[^"]*"|\S+/g)?.map((s) => s.replace(/^"|"$/g, '')) || [];
    args = [...extra, ...args];
  }
  return { exe, args, cwd: path.dirname(exe), emulator: emuId };
}

function runHelper(script, args) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args.map(String)], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(stdout.trim() || 'null')); } catch { resolve(null); }
    });
  });
}

class Launcher {
  constructor({ helpersDir, onExit }) {
    this.displayScript = path.join(helpersDir, 'display.ps1');
    this.onExit = onExit;
    this.current = null;
  }

  displayModes() {
    if (process.platform !== 'win32') return Promise.resolve([{ width: 3840, height: 2160, hz: 60 }, { width: 1920, height: 1080, hz: 60 }, { width: 1280, height: 720, hz: 60 }]);
    return runHelper(this.displayScript, ['list']).then((r) => (Array.isArray(r) ? r : r ? [r] : []));
  }

  async launch(config, game) {
    if (this.current) throw new Error('A game is already running.');
    const cmd = buildCommand(config, game);
    const mode = config.gameSettings?.[game.id]?.displayMode;
    let changedDisplay = false;
    if (mode && process.platform === 'win32') {
      const r = await runHelper(this.displayScript, ['set', mode.width, mode.height, mode.hz]);
      changedDisplay = !!r?.ok;
    }
    const child = spawn(cmd.exe, cmd.args, { cwd: cmd.cwd, detached: false, windowsHide: false, stdio: 'ignore' });
    const startedAt = Date.now();
    this.current = { child, game, startedAt, changedDisplay };
    const finish = async (error) => {
      if (!this.current || this.current.child !== child) return;
      this.current = null;
      if (changedDisplay) await runHelper(this.displayScript, ['reset']);
      this.onExit({ game, startedAt, endedAt: Date.now(), error });
    };
    child.on('exit', () => finish(null));
    child.on('error', (e) => finish(e.message));
    return { gameId: game.id, startedAt, command: [cmd.exe, ...cmd.args] };
  }

  /** Kill the running emulator and everything it spawned. */
  stop() {
    if (!this.current) return;
    const pid = this.current.child.pid;
    if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
    else this.current.child.kill();
  }
}

module.exports = { Launcher, emulatorStatus, buildCommand, systemDef };
