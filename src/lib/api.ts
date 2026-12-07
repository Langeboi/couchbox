import type { AppState, CouchboxApi, Game } from './types';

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
  ];
  const now = Date.now();
  const games: Game[] = sample.map(([system, title, description, rating, seconds], i) => ({
    id: 'g' + i, system, name: title, title, file: `C:\\ROMs\\${system}\\${title}.iso`,
    meta: { found: true, title, description, rating, ratingCount: 120, year: 1994 + i * 2, genres: ['Adventure', 'Action'], developer: 'Studio ' + (i + 1), modes: ['Single player'] },
    cover: null, hero: null,
    playtime: { seconds, lastPlayed: seconds ? now - i * 86400000 * 1.5 : null, sessions: seconds ? 3 + i : 0 },
    settings: i === 1 ? { scale: 3, favorite: true } : {},
  }));
  const state: AppState = {
    config: { emulatorRoot: 'C:\\Emulators', romRoot: 'C:\\ROMs', emulators: {}, systems: {}, retroarchCores: '', igdb: { clientId: '', clientSecret: '' }, startOnLogin: true, quitComboMs: 1500, gameSettings: {} },
    systems: [
      ['ps1', 'PlayStation', '#7f8a99', 'duckstation'], ['ps2', 'PlayStation 2', '#2c3e8c', 'pcsx2'], ['ps3', 'PlayStation 3', '#1d1d1f', 'rpcs3'], ['psp', 'PSP', '#3a3f47', 'ppsspp'],
      ['gc', 'GameCube', '#5b4aa8', 'dolphin'], ['wii', 'Wii', '#9aa3ad', 'dolphin'], ['switch', 'Switch', '#d63a3a', 'ryujinx'], ['snes', 'Super Nintendo', '#6b5fb5', 'retroarch'],
      ['n64', 'Nintendo 64', '#2f8a3b', 'retroarch'], ['dreamcast', 'Dreamcast', '#e8792b', 'retroarch'],
    ].map(([id, name, color, emulator]) => ({ id, name, color, emulator, folder: `C:\\ROMs\\${id}`, installed: id !== 'ps3' })),
    emulators: [
      ['retroarch', 'RetroArch', true], ['dolphin', 'Dolphin', true], ['pcsx2', 'PCSX2', true], ['duckstation', 'DuckStation', true], ['rpcs3', 'RPCS3', false],
      ['ppsspp', 'PPSSPP', true], ['cemu', 'Cemu', false], ['ryujinx', 'Ryujinx', true],
    ].map(([id, name, ok]) => ({ id: id as string, name: name as string, path: ok ? `C:\\Emulators\\${name}\\${id}.exe` : null, notes: null, supportsScale: id === 'dolphin' })),
    games, running: null,
    pads: [{ slot: 0, connected: true, battery: 'nimh', level: 'medium' }, { slot: 1, connected: false, battery: 'unknown', level: 'unknown' }, { slot: 2, connected: false, battery: 'unknown', level: 'unknown' }, { slot: 3, connected: false, battery: 'unknown', level: 'unknown' }],
    platform: 'web', version: '0.1.0-preview',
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
    stopGame: async () => {},
    minimize: async () => {},
    displayModes: async () => [{ width: 3840, height: 2160, hz: 60 }, { width: 2560, height: 1440, hz: 120 }, { width: 1920, height: 1080, hz: 120 }, { width: 1920, height: 1080, hz: 60 }, { width: 1280, height: 720, hz: 60 }],
    power: async () => {},
    onPads: noop, onGuide: noop, onGameStarted: noop, onGameEnded: noop, onMetaProgress: noop, onToast: noop,
  };
}

export const api: CouchboxApi = window.couchbox ?? mockApi();
export const isPreview = !window.couchbox;
