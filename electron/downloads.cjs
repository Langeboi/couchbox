// One in-flight IGDB request at a time. Pause and cancel at game boundaries
// so partially downloaded art is never treated as a finished game.
class ArtworkQueue {
  constructor(games) {
    this.pending = [...games];
    this.done = 0;
    this.total = games.length;
  }

  entries() {
    const next = this.current || this.pending[0];
    if (!next || this.cancelled) return [];
    return [
      { id: 'igdb', name: next.name, phase: this.paused ? 'Paused' : 'Game info', done: this.done, total: this.total },
      ...this.pending.slice(this.current ? 0 : 1).map(g => ({
        id: 'art-' + g.id, name: g.name, phase: 'Queued', done: null, total: null,
      })),
    ];
  }

  control(action, id) {
    if (action === 'toggle') this.paused = !this.paused;
    else if (action === 'cancel') this.cancelled = true;
    else if (action === 'next') {
      const index = this.pending.findIndex(g => 'art-' + g.id === id);
      if (index >= 0) this.pending.unshift(...this.pending.splice(index, 1));
    }
    if (!this.paused || this.cancelled) this.wake?.();
  }

  async run(fetchGame, progress) {
    while (this.pending.length && !this.cancelled) {
      if (this.paused) { await new Promise(resolve => { this.wake = resolve; }); continue; }
      this.current = this.pending.shift();
      await fetchGame(this.current);
      progress(this.current, ++this.done, this.total);
      this.current = null;
    }
    return { ok: true, count: this.done, cancelled: !!this.cancelled };
  }
}

// Disappearance alone may indicate a cancelled download or an offline drive.
// Only report completion after observing a clean fully-installed manifest.
class SteamMonitor {
  pending = new Map();
  observe(rows) {
    const completed = [];
    for (const row of rows) {
      if (row.phase === 'Installed') {
        if (this.pending.has(row.id)) completed.push(row);
        this.pending.delete(row.id);
      } else this.pending.set(row.id, row);
    }
    return completed;
  }
}
module.exports = { ArtworkQueue, SteamMonitor };
