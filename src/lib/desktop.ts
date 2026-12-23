import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { CouchboxApi } from './types';

// Talks to the Rust side (src-tauri/src/commands.rs). Every request goes through
// one command and every event through one channel.
export function desktopApi(): CouchboxApi | null {
  if (!isTauri()) return null;

  const handlers = new Map<string, Set<(payload: any) => void>>();
  const deliver = ([channel, data]: [string, unknown]) => handlers.get(channel)?.forEach(cb => cb(data));
  // An event can overtake the reply to the first request. Hold events until then,
  // or the older reply would replace, say, the games a quick scan just found.
  let early: [string, unknown][] | null = [];
  const listening = listen<[string, unknown]>('couchbox', ({ payload }) => {
    if (early) early.push(payload);
    else deliver(payload);
  });
  const on = (channel: string) => (cb: (payload: any) => void) => {
    const set = handlers.get(channel) ?? new Set();
    handlers.set(channel, set.add(cb));
    return () => { set.delete(cb); };
  };
  // JSON drops undefined, which would leave a cleared setting unchanged.
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, v) => v === undefined ? null : v));
  const call = (method: string) => async (...args: unknown[]): Promise<any> => {
    // The first request starts the background work, so be ready to hear about it.
    await listening;
    return invoke('call', { method, args: plain(args) });
  };

  // The request a window opens with: the main window's state, or the overlay's view.
  const opening = (method: string) => async () => {
    const reply = await call(method)();
    setTimeout(() => {
      const held = early ?? [];
      early = null;
      held.forEach(deliver);
    });
    return reply;
  };

  // A TV app has no use for the browser's own menu.
  window.addEventListener('contextmenu', e => e.preventDefault());

  return {
    onPreview:on('session-preview'), onRemote:on('remote'), pair:call('pair'), bluetooth:call('bluetooth'), mods:call('mods'), pressure:call('pressure'),
    state: opening('state'),
    audio: call('audio'),
    guide: call('guide'),
    queue: call('queue'),
    updates: call('updates'),
    downloads: call('downloads'),
    rescan: call('rescan'),
    fetchAllMetadata: call('fetchAllMetadata'),
    fetchMetadata: call('fetchMetadata'),
    saveConfig: call('saveConfig'),
    saveGameSettings: call('saveGameSettings'),
    launch: call('launch'),
    suspendGame: call('suspendGame'),
    resumeGame: call('resumeGame'),
    closeGame: call('closeGame'),
    displayModes: call('displayModes'),
    power: call('power'),
    createProfile: call('createProfile'),
    updateProfile: call('updateProfile'),
    removeProfile: call('removeProfile'),
    switchProfile: call('switchProfile'),
    syncNas: call('syncNas'),
    overlayView: opening('overlayView'),
    overlaySize: call('overlaySize'),
    allowFrameTiming: call('allowFrameTiming'),
    onOverlay: on('overlay'),
    onUpdate: on('update'),
    onBatchEnded: on('batch-ended'),
    onState: on('state'),
    onDisplays: on('displays'),
    onCover: on('cover'),
    onNas: on('nas'),
    onPads: on('pads'),
    onSessions: on('sessions'),
    onHome: on('home'),
    onGuide: on('guide'),
    onGameStarted: on('game-started'),
    onGameEnded: on('game-ended'),
    onMetaProgress: on('meta-progress'),
    onToast: on('toast'),
  };
}
