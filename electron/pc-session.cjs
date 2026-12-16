const path = require('node:path');
const { spawn } = require('node:child_process');
const { launchUrl } = require('./stores.cjs');
const { launchPlan } = require('./smart-launch.cjs');

// Store clients own their games. Only the observer belongs to Couchbox.
class PcSession {
  constructor({ helpersDir, open, onCover, onExit, onHome, target, watch = spawn }) {
    Object.assign(this, { helpersDir, open, onCover, onExit, onHome, target, watch });
    this.current = null;
  }

  async launch(game, profileId, settings = {}) {
    if (this.current) throw new Error('Already tracking a PC game.');
    const plan = launchPlan(game, settings, launchUrl(game));
    const s = { game, profileId, stage: 'starting', visible: false };
    this.current = s;
    this.onCover({ phase: 'starting', gameId: game.id });
    try {
      await this.open(plan.url);
      if (this.current !== s) return;
      const script = path.join(this.helpersDir, 'watch-game.ps1');
      const point = plan.display === null ? 'none' : this.target(plan.display);
      s.observer = this.watch('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
        game.file, game.system, point, String(+plan.show), String(+plan.mouse), String(+plan.borderless)],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      // If Couchbox disappears, EOF ends the helper and any mouse input.
      s.observer.stdin?.on('error', () => {});
      this.waitForPrompt(s, plan.show ? 1500 : 8000);
      let buffer = '';
      s.observer.stdout.on('data', chunk => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) this.signal(s, line.trim());
      });
      s.observer.once('error', () => this.finish(s, 'Could not monitor the game window.'));
      s.observer.once('close', code => {
        if (code) this.finish(s, 'Windows could not track this game. Check the launcher or try again.');
        else this.finish(s, s.startedAt ? null : 'No game window detected. Check the launcher and sign in.');
      });
    } catch (error) {
      this.finish(s, error.message);
    }
  }

  waitForPrompt(s, delay) {
    clearTimeout(s.reveal);
    s.reveal = setTimeout(() => this.showWindow(s, true), delay);
  }

  signal(s, stage) {
    if (this.current !== s) return;
    if (stage === 'home') { this.finish(s); this.onHome?.(); return; }
    if (!['launcher', 'loading', 'playing'].includes(stage) || s.stage === stage) return;
    if (s.stage === 'playing' && stage === 'launcher') s.startedAt = undefined;
    s.stage = stage;
    if (stage === 'loading') {
      this.showWindow(s, false);
      this.waitForPrompt(s, 8000);
    } else {
      if (stage === 'playing') s.startedAt ??= Date.now();
      this.showWindow(s, true);
    }
  }

  showWindow(s, visible) {
    if (this.current !== s || s.visible === visible) return;
    clearTimeout(s.reveal);
    s.visible = visible;
    this.onCover({ phase: visible ? 'ready' : 'starting', gameId: s.game.id });
  }

  command(action) {
    const input = this.current?.observer?.stdin;
    if (input?.writable && ['pause', 'resume', 'assist', 'play'].includes(action)) input.write(action + '\n');
  }

  finish(s, error = null) {
    if (!s || this.current !== s) return;
    this.current = null;
    clearTimeout(s.reveal);
    if (s.observer?.exitCode === null) s.observer.kill();
    const endedAt = Date.now();
    this.onExit({ ...s, endedAt, error, playedMs: s.startedAt ? endedAt - s.startedAt : 0 });
  }
}
module.exports = { PcSession };
