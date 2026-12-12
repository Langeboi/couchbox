import type { AppState, CouchboxApi, Game } from './types';

// Abstract placeholder "box art" for the browser preview, so the layout can be judged with real-looking covers.
function mockArt(seed: number, title: string, wide: boolean): string {
  const hues = [[222, 260], [265, 300], [195, 230], [12, 40], [150, 190], [330, 10], [45, 80], [280, 320], [180, 210], [20, 350]];
  const [h1, h2] = hues[seed % hues.length];
  const w = wide ? 1920 : 600, h = wide ? 1080 : 800;
  const shapes = Array.from({ length: 7 }, (_, i) => {
    const r = ((seed * 37 + i * 61) % 100) / 100;
    const cx = (r * w).toFixed(0), cy = ((((seed + 3) * (i + 5) * 17) % 100) / 100 * h * 0.8).toFixed(0);
    return `<circle cx='${cx}' cy='${cy}' r='${(80 + r * (wide ? 420 : 220)).toFixed(0)}' fill='hsl(${(h1 + i * 13) % 360} 38% ${26 + i * 4}%)' opacity='${0.18 + (i % 3) * 0.08}'/>`;
  }).join('');
  const hills = `<path d='M0 ${h * 0.72} Q ${w * 0.25} ${h * (0.55 + (seed % 3) * 0.05)} ${w * 0.5} ${h * 0.7} T ${w} ${h * 0.62} V ${h} H 0 Z' fill='hsl(${h2} 45% 12%)' opacity='.85'/>`;
  const label = wide ? '' : `<text x='40' y='${h - 70}' font-family='Segoe UI, sans-serif' font-size='46' font-weight='700' fill='white'>${title.replace(/&/g, '&amp;').replace(/'/g, '&#39;').split(':')[0].slice(0, 20)}</text><rect x='40' y='${h - 48}' width='70' height='6' fill='hsl(${h1} 50% 60%)'/>`;
  const svg0 = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='hsl(${h1} 30% 26%)'/><stop offset='1' stop-color='hsl(${h2} 20% 10%)'/></linearGradient></defs><rect width='100%' height='100%' fill='url(#g)'/>${shapes}${hills}${label}</svg>`;
  // Real box art is used in the app; the preview keeps placeholders muted.
  const svg = svg0.replace('</svg>', `<rect width='100%' height='100%' fill='#1d1e22' opacity='.55'/>${label}</svg>`);
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

// In Electron the preload script provides window.couchbox. In a plain browser
// (npm run web) we fall back to a mock so the UI can be developed anywhere.
function mockApi(): CouchboxApi {
  const sample: [string, string, string, number | null, number][] = [
    ['ps2', 'Shadow of the Colossus', 'Ride across a forbidden land and bring down sixteen towering colossi to restore a lost soul.', 91, 46800],
    ['gc', 'The Legend of Zelda: The Wind Waker', 'Sail a flooded Hyrule in search of your kidnapped sister in this cel-shaded adventure.', 94, 81000],
    ['ps1', 'Final Fantasy VII', 'A mercenary joins an eco-terrorist group and is drawn into a battle for the fate of the planet.', 92, 120000],
    ['snes', 'Super Metroid', 'Samus returns to planet Zebes to recover the stolen Metroid larva.', 95, 9000],
    ['switch', 'Hollow Knight', 'Explore a vast ruined kingdom of insects and heroes.', 89, 0],
    ['ps3', 'Demon\'s Souls', 'Fight through the fog-covered kingdom of Boletaria.', 86, 3600],
    ['wii', 'Super Mario Galaxy', 'Leap between planetoids to rescue Princess Peach.', 97, 22000],
    ['n64', 'Banjo-Kazooie', 'A bear and bird duo set out to stop a witch.', 90, 0],
    ['psp', 'Patapon', 'Lead an army of eyeball warriors with the beat of drums.', 85, 1500],
    ['dreamcast', 'Jet Set Radio', 'Tag the streets of Tokyo-to on inline skates.', 88, 0],
    ['ps2', 'Okami', 'Restore colour to a cursed land with a celestial brush.', 93, 30000],
    ['ps1', 'Metal Gear Solid', 'Infiltrate a nuclear weapons facility in Alaska.', 94, 15000],
    ['gc', 'Metroid Prime', 'Explore Tallon IV in first person.', 97, 0],
    ['snes', 'Chrono Trigger', 'Travel through time to prevent a global catastrophe.', 96, 52000],
    ['ps2', 'Ico', 'Lead a mysterious girl out of an ancient castle.', 90, 0],
    ['n64', 'Ocarina of Time', 'A young hero travels through time to stop an evil king.', 98, 61000],
    ['psp', 'Lumines', 'A block-dropping puzzle game set to music.', 89, 0],
    ['wii', 'Xenoblade Chronicles', 'Explore the bodies of two titans frozen in battle.', 92, 0],
    ['ps3', 'Journey', 'Cross a vast desert toward a distant mountain.', 92, 7200],
    ['switch', 'Celeste', 'Climb a mountain and face your inner demons.', 91, 0],
    ['dreamcast', 'Shenmue', 'Avenge your father in 1980s Yokosuka.', 89, 0],
    ['steam', 'Hades', 'Battle out of the underworld as the immortal son of Hades.', 93, 64800],
    ['steam', 'Elden Ring', 'Rise, Tarnished, and become an Elden Lord in the Lands Between.', 95, 151200],
    ['epic', 'Alan Wake 2', 'A writer and an FBI agent are pulled into a nightmare that rewrites reality.', 89, 10800],
    ['ea', 'Mass Effect Legendary Edition', 'Commander Shepard leads the fight to save the galaxy across a remastered trilogy.', 90, 0],
    ['rockstar', 'Red Dead Redemption 2', 'An outlaw gang on the run at the end of the American frontier.', 96, 216000],
    ['steam', 'Stardew Valley', 'Inherit your grandfather\'s old farm and build a new life.', 89, 0],
  ];
  const STORE = ['steam', 'epic', 'ea', 'rockstar'];
  const now = Date.now();
  const games: Game[] = sample.map(([system, title, description, rating, seconds], i) => ({
    id: 'g' + i, system, name: title, title, file: STORE.includes(system) ? `C:\\Games\\${title}` : `C:\\ROMs\\${system}\\${title}.iso`,
    ...(STORE.includes(system) ? { pc: true, store: system as Game['store'], installDir: `C:\\Games\\${title}` } : {}),
    meta: { found: true, title, description, rating, ratingCount: 120, year: 1994 + i * 2, genres: ['Adventure', 'Action'], developer: 'Studio ' + (i + 1), modes: ['Single player'] },
    cover: mockArt(i, title, false), hero: i % 3 === 0 ? mockArt(i, title, true) : null,
    playtime: { seconds, lastPlayed: seconds ? now - i * 86400000 * 1.5 : null, sessions: seconds ? 3 + i : 0 },
    addedAt: now - i * 86400000 * 3,
    settings: i === 1 ? { scale: 3, favorite: true } : {},
  }));
  const state: AppState = {
    config: { emulatorRoot: 'C:\\Emulators', romRoot: 'C:\\ROMs', emulators: {}, systems: {}, retroarchCores: '', igdb: { clientId: '', clientSecret: '' }, startOnLogin: true, quitComboMs: 1500, quickResume: true, quickResumeSlots: 3, separateSaves: true, askProfileOnStart: true, nas: { enabled: true, path: '\\\\nas\\games\\couchbox' }, pcStores: { steam: true, epic: true, ea: true, rockstar: true }, gameSettings: {} },
    systems: [
      ['ps1', 'PlayStation', '#7f8a99', 'duckstation'], ['ps2', 'PlayStation 2', '#2c3e8c', 'pcsx2'], ['ps3', 'PlayStation 3', '#1d1d1f', 'rpcs3'], ['psp', 'PSP', '#3a3f47', 'ppsspp'],
      ['gc', 'GameCube', '#5b4aa8', 'dolphin'], ['wii', 'Wii', '#9aa3ad', 'dolphin'], ['switch', 'Switch', '#d63a3a', 'ryujinx'], ['snes', 'Super Nintendo', '#6b5fb5', 'retroarch'],
      ['n64', 'Nintendo 64', '#2f8a3b', 'retroarch'], ['dreamcast', 'Dreamcast', '#e8792b', 'retroarch'],
    ].map(([id, name, color, emulator]) => ({ id, name, color, emulator, folder: `C:\\ROMs\\${id}`, installed: id !== 'ps3' }) as AppState['systems'][number])
      .concat([['steam', 'Steam', '#2a475e'], ['epic', 'Epic Games', '#3a3a3a'], ['ea', 'EA app', '#5a2a2a'], ['rockstar', 'Rockstar Games', '#6b5a1f']]
        .map(([id, name, color]) => ({ id, name, color, emulator: id, folder: '', installed: true, pc: true }))),
    emulators: [
      ['retroarch', 'RetroArch', true], ['dolphin', 'Dolphin', true], ['pcsx2', 'PCSX2', true], ['duckstation', 'DuckStation', true], ['rpcs3', 'RPCS3', false],
      ['ppsspp', 'PPSSPP', true], ['cemu', 'Cemu', false], ['ryujinx', 'Ryujinx', true],
    ].map(([id, name, ok]) => ({ id: id as string, name: name as string, path: ok ? `C:\\Emulators\\${name}\\${id}.exe` : null, notes: null, supportsScale: id === 'dolphin', savesOnClose: id === 'retroarch' || id === 'duckstation' })),
    games, sessions: [
      { gameId: 'g0', state: 'suspended', startedAt: now - 3600e3, suspendedAt: now - 20 * 60e3, playedMs: 47 * 60e3, emulator: 'pcsx2' },
      { gameId: 'g6', state: 'suspended', startedAt: now - 7200e3, suspendedAt: now - 2 * 3600e3, playedMs: 25 * 60e3, emulator: 'dolphin' },
      { gameId: 'g25', state: 'suspended', startedAt: now - 5400e3, suspendedAt: now - 5 * 60e3, playedMs: 84 * 60e3, emulator: 'rockstar', pc: true },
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
    platform: 'web', version: '0.2.0-preview',
  };
  const noop = () => () => {};
  return {
    state: async () => state,
    rescan: async () => state,
    fetchAllMetadata: async () => ({ ok: false, error: 'Preview mode: metadata needs the desktop app.' }),
    fetchMetadata: async (id) => state.games.find((g) => g.id === id) || null,
    saveConfig: async (p) => { Object.assign(state.config, p); return state; },
    saveGameSettings: async (id, s) => { const g = state.games.find((x) => x.id === id)!; g.settings = { ...g.settings, ...s }; return { ...g }; },
    launch: async () => ({ ok: false, error: 'Preview mode: games launch from the desktop app.' }),
    suspendGame: async () => true,
    resumeGame: async () => null,
    closeGame: async (id) => { state.sessions = state.sessions.filter((s) => s.gameId !== id); },
    peekCover: async () => {},
    displayModes: async () => [{ width: 3840, height: 2160, hz: 60 }, { width: 2560, height: 1440, hz: 120 }, { width: 1920, height: 1080, hz: 120 }, { width: 1920, height: 1080, hz: 60 }, { width: 1280, height: 720, hz: 60 }],
    power: async () => {},
    createProfile: async (name) => { const p = { id: 'p' + Date.now(), name, color: '#b07cff', createdAt: Date.now() }; state.profiles = [...state.profiles, p]; return { profile: p, state: { ...state } }; },
    updateProfile: async (id, patch) => { state.profiles = state.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)); return { ...state }; },
    removeProfile: async (id) => { state.profiles = state.profiles.filter((p) => p.id !== id); return { ...state }; },
    switchProfile: async (id) => { state.activeProfile = id; return { ok: true, state: { ...state } }; },
    syncNas: async () => state.nas,
    onPads: noop, onState: noop, onCover: noop, onNas: noop, onSessions: noop, onHome: noop, onGuide: noop, onGameStarted: noop, onGameEnded: noop, onMetaProgress: noop, onToast: noop,
  };
}

export const api: CouchboxApi = window.couchbox ?? mockApi();
export const isPreview = !window.couchbox;
