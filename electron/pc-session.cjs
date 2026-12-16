const path = require('node:path');
const { spawn } = require('node:child_process');
const { launchUrl } = require('./stores.cjs');

// PC games are owned by their store. Only the observer belongs to Couchbox.
class PcSession {
  constructor({ helpersDir, open, onCover, onExit, watch = spawn }) {
    Object.assign(this, { helpersDir, open, onCover, onExit, watch });
    this.current = null;
  }

  async launch(game, profileId) {
    if (this.current) throw new Error('Already tracking a PC game.');
    const url = launchUrl(game);
    const s = { game, profileId };
    this.current = s;
    this.onCover({ phase: 'starting', gameId: game.id });
    try {
      await this.open(url);
      if (this.current !== s) return;
      const script = path.join(this.helpersDir, 'watch-game.ps1');
      s.observer = this.watch('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, game.file],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      // Reveal store sign-in, update and consent prompts even if no game starts.
      s.reveal = setTimeout(() => this.reveal(s), 8000);
      s.observer.stdout.once('data', () => {
        if (this.current !== s) return;
        s.startedAt = Date.now();
        this.reveal(s);
      });
      s.observer.once('error', () => this.finish(s, 'Could not monitor the game window.'));
      s.observer.once('exit', () => this.finish(s, s.startedAt ? null : 'No game window detected. Check the launcher and sign in.'));
    } catch (error) {
      this.finish(s, error.message);
    }
  }

  reveal(s) {
    if (this.current !== s || s.visible) return;
    clearTimeout(s.reveal);
    s.visible = true;
    this.onCover({ phase: 'ready', gameId: s.game.id });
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
