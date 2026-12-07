// Built-in emulator and system definitions.
// Every value here can be overridden from Settings (stored in config.json).
//
// Argument templates support these placeholders:
//   {rom}      full path to the game file
//   {core}     full path to the RetroArch core DLL for the system
//   {scale}    internal resolution multiplier picked for the game (1..8)
//   {romdir}   folder containing the game file
//
// resumeArgs: extra arguments that load the game's "resume" save state, for
// emulators that write one when they are closed normally. Used by Quick Resume
// to continue where you left off even after the PC was turned off.

/** @typedef {{ id:string, name:string, exe:string[], args:string[], scaleArgs?:string[], resumeArgs?:string[], savesOnClose?:boolean, notes?:string }} EmulatorDef */

/** @type {Record<string, EmulatorDef>} */
const EMULATORS = {
  retroarch: {
    id: 'retroarch',
    name: 'RetroArch',
    exe: ['RetroArch\\retroarch.exe', 'RetroArch-Win64\\retroarch.exe'],
    args: ['-f', '--appendconfig', '{autostate}', '-L', '{core}', '{rom}'],
    savesOnClose: true,
    notes: 'Internal resolution is a per-core option in RetroArch. Set it once from the Quick Menu.',
  },
  dolphin: {
    id: 'dolphin',
    name: 'Dolphin',
    exe: ['Dolphin-x64\\Dolphin.exe', 'Dolphin Emulator\\Dolphin.exe'],
    // Batch mode, full screen, rendered in its own window, and no "are you sure?" on quit.
    args: ['-b', '-C', 'Dolphin.Display.Fullscreen=True', '-C', 'Dolphin.Display.RenderToMain=False', '-C', 'Dolphin.Interface.ConfirmStop=False', '-e', '{rom}'],
    scaleArgs: ['-C', 'GFX.Settings.InternalResolution={scale}'],
  },
  pcsx2: {
    id: 'pcsx2',
    name: 'PCSX2',
    exe: ['PCSX2\\pcsx2-qt.exe', 'PCSX2\\pcsx2.exe'],
    args: ['-batch', '-nogui', '-fullscreen', '--', '{rom}'],
    notes: 'Upscaling is set per game in PCSX2 (right click > Properties > Graphics).',
  },
  duckstation: {
    id: 'duckstation',
    name: 'DuckStation',
    exe: ['DuckStation\\duckstation-qt-x64-ReleaseLTCG.exe', 'DuckStation\\duckstation-qt.exe'],
    args: ['-batch', '-nogui', '-fullscreen', '--', '{rom}'],
    resumeArgs: ['-resume'],
    savesOnClose: true,
  },
  rpcs3: {
    id: 'rpcs3',
    name: 'RPCS3',
    exe: ['RPCS3\\rpcs3.exe'],
    args: ['--no-gui', '--fullscreen', '{rom}'],
  },
  ppsspp: {
    id: 'ppsspp',
    name: 'PPSSPP',
    exe: ['PPSSPP\\PPSSPPWindows64.exe'],
    // Exit PPSSPP when the game is quit instead of showing its menu.
    args: ['--fullscreen', '--pause-menu-exit', '{rom}'],
  },
  cemu: {
    id: 'cemu',
    name: 'Cemu',
    exe: ['Cemu\\Cemu.exe'],
    args: ['-f', '-g', '{rom}'],
  },
  ryujinx: {
    id: 'ryujinx',
    name: 'Ryujinx',
    exe: ['Ryujinx\\Ryujinx.exe', 'publish\\Ryujinx.exe'],
    args: ['--fullscreen', '{rom}'],
  },
  eden: {
    id: 'eden',
    name: 'Eden',
    exe: ['Eden\\eden.exe'],
    args: ['-f', '-g', '{rom}'],
  },
  citron: {
    id: 'citron',
    name: 'Citron',
    exe: ['Citron\\citron.exe'],
    args: ['-f', '-g', '{rom}'],
  },
  azahar: {
    id: 'azahar',
    name: 'Azahar',
    exe: ['Azahar\\azahar.exe'],
    args: ['-f', '{rom}'],
  },
  melonds: {
    id: 'melonds',
    name: 'melonDS',
    exe: ['melonDS\\melonDS.exe'],
    args: ['-f', '{rom}'],
  },
  xemu: {
    id: 'xemu',
    name: 'xemu',
    exe: ['xemu\\xemu.exe'],
    args: ['-full-screen', '-dvd_path', '{rom}'],
  },
  xenia: {
    id: 'xenia',
    name: 'Xenia Canary',
    exe: ['xenia_canary\\xenia_canary.exe', 'Xenia\\xenia_canary.exe'],
    args: ['--fullscreen=true', '{rom}'],
  },
};

/**
 * Systems: which emulator runs them, which file extensions count as games,
 * and the IGDB platform id used for metadata lookups.
 */
const SYSTEMS = [
  { id: 'nes', name: 'NES', emulator: 'retroarch', core: 'mesen_libretro.dll', ext: ['nes', 'zip'], igdb: 18, color: '#b3322f' },
  { id: 'snes', name: 'Super Nintendo', emulator: 'retroarch', core: 'snes9x_libretro.dll', ext: ['sfc', 'smc', 'zip'], igdb: 19, color: '#6b5fb5' },
  { id: 'n64', name: 'Nintendo 64', emulator: 'retroarch', core: 'mupen64plus_next_libretro.dll', ext: ['z64', 'n64', 'v64', 'zip'], igdb: 4, color: '#2f8a3b' },
  { id: 'gb', name: 'Game Boy', emulator: 'retroarch', core: 'gambatte_libretro.dll', ext: ['gb', 'gbc', 'zip'], igdb: 33, color: '#7d8a3a' },
  { id: 'gba', name: 'Game Boy Advance', emulator: 'retroarch', core: 'mgba_libretro.dll', ext: ['gba', 'zip'], igdb: 24, color: '#4a3f9a' },
  { id: 'nds', name: 'Nintendo DS', emulator: 'melonds', ext: ['nds'], igdb: 20, color: '#8a8f99' },
  { id: '3ds', name: 'Nintendo 3DS', emulator: 'azahar', ext: ['3ds', 'cci', 'cxi', '3dsx'], igdb: 37, color: '#c0392b' },
  { id: 'gc', name: 'GameCube', emulator: 'dolphin', ext: ['iso', 'gcm', 'rvz', 'gcz', 'ciso'], igdb: 21, color: '#5b4aa8' },
  { id: 'wii', name: 'Wii', emulator: 'dolphin', ext: ['iso', 'wbfs', 'rvz', 'wad'], igdb: 5, color: '#9aa3ad' },
  { id: 'wiiu', name: 'Wii U', emulator: 'cemu', ext: ['wud', 'wux', 'wua', 'rpx'], igdb: 41, color: '#1f8fc9' },
  { id: 'switch', name: 'Switch', emulator: 'ryujinx', ext: ['nsp', 'xci'], igdb: 130, color: '#d63a3a' },
  { id: 'genesis', name: 'Mega Drive', emulator: 'retroarch', core: 'genesis_plus_gx_libretro.dll', ext: ['md', 'gen', 'bin', 'zip'], igdb: 29, color: '#2b2b2b' },
  { id: 'saturn', name: 'Saturn', emulator: 'retroarch', core: 'mednafen_saturn_libretro.dll', ext: ['cue', 'chd'], igdb: 32, color: '#3c4a5c' },
  { id: 'dreamcast', name: 'Dreamcast', emulator: 'retroarch', core: 'flycast_libretro.dll', ext: ['gdi', 'cdi', 'chd'], igdb: 23, color: '#e8792b' },
  { id: 'arcade', name: 'Arcade', emulator: 'retroarch', core: 'fbneo_libretro.dll', ext: ['zip', '7z'], igdb: 52, color: '#c9a227' },
  { id: 'ps1', name: 'PlayStation', emulator: 'duckstation', ext: ['cue', 'chd', 'pbp', 'm3u', 'iso'], igdb: 7, color: '#7f8a99' },
  { id: 'ps2', name: 'PlayStation 2', emulator: 'pcsx2', ext: ['iso', 'chd', 'cso', 'gz'], igdb: 8, color: '#2c3e8c' },
  { id: 'ps3', name: 'PlayStation 3', emulator: 'rpcs3', ext: ['bin', 'iso'], romIsEboot: true, igdb: 9, color: '#1d1d1f' },
  { id: 'psp', name: 'PSP', emulator: 'ppsspp', ext: ['iso', 'cso', 'pbp', 'chd'], igdb: 38, color: '#3a3f47' },
  { id: 'xbox', name: 'Xbox', emulator: 'xemu', ext: ['iso', 'xiso'], igdb: 11, color: '#2e8b2e' },
  { id: 'x360', name: 'Xbox 360', emulator: 'xenia', ext: ['iso', 'xex', 'zar'], igdb: 12, color: '#5aa02c' },
];

module.exports = { EMULATORS, SYSTEMS };
