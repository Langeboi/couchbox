import type { GuideState, AppState, CouchboxApi, Game, OverlayView, Transfer } from './types';
import { desktopApi } from './desktop';

// Preview only. Each original cover occupies one cell of a 4 × 3 atlas.
// A single decode supplies the whole shelf, grid, detail and launch views.
function demoCovers() {
  const img = new Image();
  img.src = './demo/library.png';
  return img.decode().then(() => {
    const canvas = document.createElement('canvas');
    const size = canvas.height = canvas.width = Math.floor(img.naturalWidth / 4) - 4;
    const ctx = canvas.getContext('2d')!;
    return Array.from({ length: 12 }, (_, i) => {
      const x = (i % 4) * img.naturalWidth / 4;
      const y = Math.floor(i / 4) * img.naturalHeight / 3;
      ctx.drawImage(img, x + 2, y + 2, size, size, 0, 0, size, size);
      return canvas.toDataURL('image/jpeg', 0.93);
    });
  });
}

// In a plain browser (npm run web) there is no Rust side, so a mock lets the UI
// be developed anywhere.
function mockApi(): CouchboxApi {
  const sample = [
    ['ps3', 'Ridgeline', 'Cross the northern peaks on foot and retrace the last expedition of a missing cartographer.', 'Adventure'],
    ['steam', 'Apex Run', 'Race through the mountain passes of the Italian Alps.', 'Racing'],
    ['gc', 'Lumen', 'Lead a forest spirit home through a flooded valley.', 'Platformer'],
    ['ps3', 'Emberfall', 'Return to the citadel before the last fire dies.', 'Role-playing'],
    ['psp', 'Neon Sky', 'Navigate a city of rival couriers after dark.', 'Action'],
    ['wii', 'Tidal', 'Track a pod of whales through the midnight zone.', 'Exploration'],
    ['gc', 'Drift', 'Plot a route back to a silent space station.', 'Puzzle'],
    ['ps1', 'Rook', 'Solve a mystery at a remote coastal manor.', 'Adventure'],
    ['switch', 'Wilds', 'Follow the spring bloom through the highlands.', 'Platformer'],
    ['ps2', 'Obsidian', 'Defend an icebound mountain kingdom.', 'Strategy'],
    ['dreamcast', 'Solaris', 'Pilot a research craft through a solar storm.', 'Simulation'],
    ['snes', 'Parade', 'Make music together in a town of robots.', 'Rhythm'],
  ];
  const covers = demoCovers().catch(() => []);
  const now = Date.now();
  const games: Game[] = sample.map(([system, title, description, genre], i) => ({
    ...(system === 'steam' ? { pc: true, file: 'C:\\Games\\Apex Run' } : { file: `C:\\ROMs\\${system}\\${title}.iso` }),
    id: 'g' + i, system, name: title, title,
    meta: { found: true, title, description, rating: 91 - i, ratingCount: 120, year: 2013 + i, genres: [genre], developer: 'Studio ' + (i + 1), modes: ['Single player'] },
    cover: null, hero: i === 0 ? './demo/ridgeline.png' : null,
    logo: i === 0 ? './demo/wordmark.svg' : null,
    playtime: { seconds: 48540 - i * 2400, lastPlayed: now - 7200000 - i * 86400000, sessions: 12 + i },
    addedAt: now - i * 86400000 * 3,
    settings: i === 1 ? { scale: 3, favorite: true } : {},
  }));
  const state: AppState = {
    config: { emulatorRoot: 'C:\\Emulators', romRoot: 'C:\\ROMs', portRoot: 'C:\\Ports', emulators: {}, systems: {}, retroarchCores: '', igdb: { clientId: '', clientSecret: '' }, startOnLogin: true, quitComboMs: 1500, quickResume: true, quickResumeSlots: 3, separateSaves: true, askProfileOnStart: true, nas: { enabled: true, path: '\\\\nas\\games\\couchbox' }, overlay: { style: 'off', position: 'topLeft', size: 'medium', show: ['fps', 'gpu', 'cpu', 'ram'] }, gameSettings: {} },
    systems: [
      ['steam', 'Steam', '#66c0f4', ''],
      ['ps1', 'PlayStation', '#7f8a99', 'duckstation'], ['ps2', 'PlayStation 2', '#2c3e8c', 'pcsx2'], ['ps3', 'PlayStation 3', '#1d1d1f', 'rpcs3'], ['psp', 'PSP', '#3a3f47', 'ppsspp'],
      ['gc', 'GameCube', '#5b4aa8', 'dolphin'], ['wii', 'Wii', '#9aa3ad', 'dolphin'], ['switch', 'Switch', '#d63a3a', 'eden'], ['switch2', 'Switch 2', '#e60012', 'lichiibox'], ['snes', 'Super Nintendo', '#6b5fb5', 'retroarch'],
      ['n64', 'Nintendo 64', '#2f8a3b', 'retroarch'], ['dreamcast', 'Dreamcast', '#e8792b', 'retroarch'],
    ].map(([id, name, color, emulator]) => ({ id, name, color, emulator, folder: `C:\\ROMs\\${id}`, installed: true })),
    emulators: [
      ['retroarch', 'RetroArch', true], ['dolphin', 'Dolphin', true], ['pcsx2', 'PCSX2', true], ['duckstation', 'DuckStation', true], ['rpcs3', 'RPCS3', true],
      ['ppsspp', 'PPSSPP', true], ['cemu', 'Cemu', false], ['eden', 'Eden', true], ['lichiibox', 'Lichiibox', true],
    ].map(([id, name, ok]) => ({ id: id as string, name: name as string, path: ok ? `C:\\Emulators\\${name}\\${id}.exe` : null, notes: null, supportsScale: id === 'dolphin', savesOnClose: id === 'pcsx2' || id === 'retroarch' || id === 'duckstation' })),
    games, sessions: [
      { gameId: 'g0', state: 'suspended', startedAt: now - 3600e3, suspendedAt: now - 20 * 60e3, playedMs: 47 * 60e3, emulator: 'rpcs3' },
      { gameId: 'g6', state: 'suspended', startedAt: now - 7200e3, suspendedAt: now - 2 * 3600e3, playedMs: 25 * 60e3, emulator: 'dolphin' },
    ],
    pads: [{ slot: 0, connected: true, battery: 'nimh', level: 'medium' }, { slot: 1, connected: false, battery: 'unknown', level: 'unknown' }, { slot: 2, connected: false, battery: 'unknown', level: 'unknown' }, { slot: 3, connected: false, battery: 'unknown', level: 'unknown' }],
    profiles: [
      { id: 'p1', name: 'Lange', color: '#4d8dff', createdAt: now },
      { id: 'p2', name: 'Guest', color: '#3dd68c', createdAt: now },
      { id: 'p3', name: 'Kids', color: '#ff8a3d', createdAt: now },
    ],
    activeProfile: 'p1',
    nas: { state: 'ok', lastSync: now - 4 * 60e3, error: null, pushed: 3, pulled: 0 },
    saves: [
      { id: 'pcsx2', name: 'PCSX2', supported: true, dirs: [{ name: 'memcards', path: 'C:\\Users\\you\\Documents\\PCSX2\\memcards', state: 'linked' }, { name: 'sstates', path: 'C:\\Users\\you\\Documents\\PCSX2\\sstates', state: 'linked' }] },
      { id: 'dolphin', name: 'Dolphin', supported: true, dirs: [{ name: 'GC', path: 'C:\\Users\\you\\AppData\\Roaming\\Dolphin Emulator\\GC', state: 'linked' }] },
      { id: 'retroarch', name: 'RetroArch', supported: true, dirs: [{ name: 'saves + states', path: 'Set per launch', state: 'linked' }] },
    ],
    activeDisplay: 1,
    displays: [
      { id: 1, name: 'PC monitor', primary: true, width: 2560, height: 1440, hz: 144 },
      { id: 2, name: 'Living room TV', primary: false, width: 3840, height: 2160, hz: 60 },
    ],
    platform: 'web', version: '0.6.0-preview',
  };
  let guide: ((p: GuideState | null) => void) | undefined;
  let open = false;
  const audio = { index: 0, names: ['Living room TV', 'Headphones'], volume: 35, muted: false };
  const noop = () => () => {};
  // Sample readings: a steady 60 FPS with a stutter now and then.
  const overlayView = (): OverlayView => {
    const history = Array.from({ length: 120 }, (_, i) => 16.7 + Math.random() - 0.5 + (i % 47 === 20 ? 5 : 0));
    return { settings: state.config.overlay, screen: innerWidth * devicePixelRatio, reading: {
      timing: 'ready', frames: { fps: 60, frameMs: 16.7, history }, cpu: 38, gpu: 71, gpuTempC: 64,
      vramUsed: 6.2 * 1024 ** 3, vramTotal: 12 * 1024 ** 3, ramUsed: 11.4 * 1024 ** 3, ramTotal: 32 * 1024 ** 3,
    } };
  };
  // Sample downloads: one that moves at an uneven speed, one paused and some artwork.
  let art = ['g2', 'g3', 'g5', 'g6', 'g7'];
  let artPaused = false;
  let bytes = 28.4e9;
  let at = performance.now();
  const transfers = (): Transfer[] => {
    const t = performance.now();
    bytes = Math.min(48.6e9, bytes + (t - at) * 1000 * (62 + 14 * Math.sin(t / 9000) + 9 * Math.sin(t / 2300)));
    at = t;
    const row = (id: string, game: string, phase: string, done: number | null = null, total: number | null = null): Transfer =>
      ({ id, game, name: games.find(g => g.id === game)!.title, phase, done, total, cover: null, hero: null, logo: null });
    return [
      row('steam-1', 'g1', 'Downloading', Math.floor(bytes), 48.6e9), row('steam-4', 'g4', 'Paused', 6.1e9, 17.2e9),
      ...art.map((g, i) => i ? row('art-' + g, g, 'Queued') : row('igdb', g, artPaused ? 'Paused' : 'Game info', 7, 12)),
    ];
  };
  return {
    state: async () => {
      const art = await covers;
      games.forEach((g, i) => { g.cover = art[i] || null; });
      return state;
    },
    downloads: async () => transfers(),
    queue: async (action, id) => {
      if (action === 'toggle') artPaused = !artPaused;
      if (action === 'cancel') art = [];
      if (action === 'next') art = [art[0], ...art.filter(g => 'art-' + g === id), ...art.slice(1).filter(g => 'art-' + g !== id)];
    },
    onBatchEnded: noop, onUpdate: noop,
    updates: async () => ({ phase: 'unavailable' }),
    audio: async action => {
      if (action === 'mute') audio.muted = !audio.muted;
      if (action === 'next' || action === 'prev') audio.index = 1 - audio.index;
      if (action === 'up' || action === 'down') audio.volume = Math.min(100, Math.max(0, audio.volume + (action === 'up' ? 5 : -5)));
      return { ...audio };
    },
    guide: async action => { open = action === 'toggle' && !open; guide?.(open ? { pc: false } : null); },
    onGuide: cb => { guide = cb; return () => { guide = undefined; }; },
    rescan: async () => state,
    fetchAllMetadata: async () => ({ ok: false, error: 'Preview mode: metadata needs the desktop app.' }),
    fetchMetadata: async (id) => state.games.find((g) => g.id === id) || null,
    saveConfig: async (p) => { Object.assign(state.config, p); state.activeDisplay = state.config.displayId ?? 1; return { ...state }; },
    saveGameSettings: async (id, s) => { const g = state.games.find((x) => x.id === id)!; g.settings = { ...g.settings, ...s }; return { ...g }; },
    launch: async () => ({ ok: false, error: 'Preview mode: games launch from the desktop app.' }),
    suspendGame: async () => true,
    resumeGame: async () => null,
    closeGame: async (id) => { state.sessions = state.sessions.filter((s) => s.gameId !== id); },
    displayModes: async () => [state.displays[state.activeDisplay - 1], { width: 2560, height: 1440, hz: 120 }, { width: 1920, height: 1080, hz: 120 }, { width: 1920, height: 1080, hz: 60 }, { width: 1280, height: 720, hz: 60 }],
    power: async () => {},
    createProfile: async (name) => { const p = { id: 'p' + Date.now(), name, color: '#b07cff', createdAt: Date.now() }; state.profiles = [...state.profiles, p]; return { profile: p, state: { ...state } }; },
    updateProfile: async (id, patch) => { state.profiles = state.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)); return { ...state }; },
    removeProfile: async (id) => { state.profiles = state.profiles.filter((p) => p.id !== id); return { ...state }; },
    switchProfile: async (id) => { state.activeProfile = id; return { ok: true, state: { ...state } }; },
    syncNas: async () => state.nas,
    overlayView: async () => overlayView(), overlaySize: async () => {}, allowFrameTiming: async () => true,
    onOverlay: cb => { const t = setInterval(() => { if (state.config.overlay.style !== 'off') cb(overlayView()); }, 500); return () => clearInterval(t); },
    onPreview:noop, pair:async()=>null, bluetooth:async()=>{}, mods:async()=>'Requires the Windows app',
    pressure:async()=>({available:null,sessions:state.sessions}),
    onDisplays: noop, onPads: noop, onState: noop, onCover: noop, onNas: noop, onSessions: noop, onHome: noop, onGameStarted: noop, onGameEnded: noop, onMetaProgress: noop, onToast: noop,
  };
}

const desktop = desktopApi();
export const api: CouchboxApi = desktop ?? mockApi();
export const isPreview = !desktop;
