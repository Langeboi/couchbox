import type { Reading, AppState, GameSettings, Game, DisplayMode } from './types';
import { api } from './api';

export const openConsole = (game?: Game) =>
  window.dispatchEvent(new CustomEvent('console-panel', { detail: game?.id || '' }));
export const profiles = ['Original', 'Quality', 'Balanced', 'Performance', 'Custom'];
export function preset(state: AppState, game: Game, modes: DisplayMode[], profile: string): Partial<GameSettings> {
  const d = state.displays.find((x) => x.id === state.activeDisplay);
  const target = ({ Quality: 2160, Balanced: 1440, Performance: 1080 } as Record<string, number>)[profile];
  const patch: Partial<GameSettings> = { performance: profile };
  if (profile === 'Custom') return patch;
  // Never trade refresh rate or aspect ratio for pixels.
  const mode =
    d && target
      ? modes
          .filter(
            (m) =>
              m.hz >= d.hz &&
              m.height <= Math.min(d.height, target) &&
              m.width * d.height === m.height * d.width &&
              m.height >= 720,
          )
          .sort((a, b) => b.height - a.height || b.hz - a.hz)[0]
      : null;
  patch.displayModes = { ...game.settings.displayModes, [state.activeDisplay]: mode || null };
  const id = game.settings.emulator || state.systems.find((s) => s.id === game.system)?.emulator;
  if (state.emulators.find((e) => e.id === id)?.supportsScale) {
    if (id === 'rpcs3')
      patch.rpcs3Scale = ({ Quality: 300, Balanced: 200, Performance: 100 } as Record<string, number>)[profile] || 0;
    else patch.scale = ({ Quality: 4, Balanced: 3, Performance: 2 } as Record<string, number>)[profile] || 1;
  }
  return patch;
}

export function report(samples: Reading[]) {
  const ms = samples.flatMap((r) => (r.frames?.frameMs ? [r.frames.frameMs] : [])).sort((a, b) => a - b);
  const mean = (key: 'gpu' | 'cpu') => {
    const values = samples.flatMap((r) => (r[key] == null ? [] : [r[key]]));
    return values.length ? Math.round(values.reduce((a, b) => a + b) / values.length) : null;
  };
  const gpu = mean('gpu'),
    cpu = mean('cpu');
  const advice = samples.some((r) => (r.gpuTempC || 0) >= 84)
    ? 'High GPU temperature · check cooling'
    : samples.some((r) => r.vramTotal && (r.vramUsed || 0) / r.vramTotal > 0.9)
      ? 'VRAM pressure · lower textures'
      : gpu != null && gpu >= 95
        ? 'GPU busy · try Performance'
        : cpu != null && cpu > 80 && gpu != null && gpu < 80
          ? 'Possible CPU limit · avoid raising game speed'
          : 'No clear bottleneck';
  return [
    ms.length ? ms[Math.floor(ms.length * 0.95)].toFixed(1) + ' ms p95' : 'Timing unavailable',
    'GPU ' + (gpu ?? '–') + '%',
    'CPU ' + (cpu ?? '–') + '%',
    advice,
  ].join(' · ');
}

// Keep a short rolling sample while the game is actually running, excluding Guide pauses.
export const previews = new Map<string, string>();
export function interrupted(profile: string): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem('sessions:' + profile) || '[]');
    return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
export function monitor() {
  let id = '',
    samples: Reading[] = [],
    paused = false;
  const set = (next: string) => {
    if (next !== id) {
      id = next;
      samples = [];
    }
  };
  const off = [
    api.onPreview(({ id, pixels }) => {
      if (pixels.length !== 256 * 144 * 4) return;
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 144;
      canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels), 256, 144), 0, 0);
      previews.set(id, canvas.toDataURL('image/jpeg', 0.85));
    }),
    api.onGameStarted((e) => set(e.gameId)),
    api.onSessions((s) => set(s.find((x) => x.state === 'running')?.gameId || '')),
    api.onGuide((g) => {
      paused = !!g;
    }),
    api.onGameEnded((e) => {
      previews.delete(e.gameId);
      if (id === e.gameId) set('');
    }),
    api.onOverlay(({ reading }) => {
      if (!id || paused || !reading) return;
      samples.push(reading);
      if (samples.length > 60) samples.shift();
      if (samples.length >= 10) localStorage.setItem('bench:' + id, report(samples));
    }),
  ];
  return () => off.forEach((f) => f());
}
