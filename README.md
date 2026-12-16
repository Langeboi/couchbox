# Couchbox

A controller-first, full-screen frontend for a Windows PC under the TV. Turn the PC on and Couchbox is what you see: your installed PC games and emulator library in one dark grey, console-style interface.

- **One library for all your emulators**: RetroArch, Dolphin, PCSX2, DuckStation, RPCS3, PPSSPP, Cemu, Ryujinx / Eden / Citron, Azahar, melonDS, xemu and Xenia Canary.
- **Game info**: descriptions, ratings, genres, release year, developer, cover and background art from IGDB, cached locally.
- **Per-game settings**: emulator choice, internal render resolution (Dolphin today), TV output mode (switches the TV resolution / refresh rate while the game runs and back afterwards), favorites.
- **Controllers**: connected pads with type (PlayStation / Xbox / Nintendo / generic), wired or wireless, battery level for XInput pads, and a live button tester.
- **Time played**: tracked per game automatically, with last played and session count.
- **Box art first**: a 3D box art carousel or a box art grid, on a dark grey backdrop with a faint tint from the selected cover.
- **Sort & search**: sort by name, recently played, most played, rating, year, recently added or system; search with an on-screen keyboard; A to Z jump with LT/RT.
- **Quick Resume**: hold **Back + Start** (View + Menu, Create + Options) or press Guide to suspend the game in memory and go back to Couchbox. Up to 3 games stay suspended; pick one to continue instantly. RetroArch and DuckStation also save a resume state on close and continue from it next time, even after a reboot.
- **Profiles**: "Who's playing?" at startup; each profile has its own playtime, favorites and saves.
- **NAS sync**: saves and playtime for every profile are synced with a NAS folder, with old versions kept.
- **Boots into Couchbox**: optionally start on sign-in or replace the Windows shell entirely.

## PC games and downloads (preview)

Extract the entire Windows x64 ZIP to a permanent folder and run `Couchbox.exe`. The ZIP build is unsigned. It uses the same Windows user data as an installed copy. Back up your existing Couchbox data first if you are testing on your main PC. Keep **Start Couchbox when Windows starts** off until you have tested returning from a game and exiting to the desktop.

Sign in to your game launchers and finish any first-run prompts. Couchbox refreshes installed PC games at startup. Use **Settings > Rescan games** after installing or removing games.

| Source | How it works | Limits |
| --- | --- | --- |
| Steam | Reads the Steam registry location, libraryfolders.vdf and installed app manifests across libraries. Uses local portrait art when available. | Set the folder containing Steam.exe in Settings if detection fails. Some tools also have manifests. |
| Epic Games | Reads completed installations from EpicGamesLauncher manifests in ProgramData. | Games without a launch executable in the manifest are skipped. |
| EA app (experimental) | Looks for Origin Games registry entries with an install directory and uses the EA launch protocol. | Missing or obsolete offer IDs can prevent discovery or launch. For a known offer ID, add an entry like the one below to config.json. |

With Couchbox closed, merge this property into `%APPDATA%\Couchbox\config.json`, substituting your actual title, folder and offer ID.

```json
{
  "eaGames": [
    { "name": "Example", "folder": "D:\\EA Games\\Example", "offerId": "Origin.OFR:12345" }
  ]
}
```

PC games open through their launcher. Quit inside the game to return. Couchbox looks for a visible window under the installation folder, reveals the launcher after eight seconds if needed, and stops waiting after 90 seconds. It allows five seconds for hand-offs between game windows. External executables, elevated processes and unusually slow launches may evade detection. Hold **Back + Start** on an XInput pad to stop tracking and return without closing the game. PC games use their own saves and launcher accounts. Quick Resume, per-profile save redirection and TV output switching apply to emulators.

Choose the **down arrow** in the top bar for Downloads. Use up/down to browse and B to return. This page reads Steam manifest snapshots every two seconds while open, plus Couchbox's IGDB batch progress. Estimates use changes in downloaded bytes and can lag or jump. A completed transfer can still be installing. Manage downloads in the original launcher. Epic and EA progress is unavailable. The network indicator reports OS connectivity, which does not guarantee internet access.

With Twitch credentials configured, missing titles are sent to IGDB automatically on startup and rescan. Turn off **Automatically fetch missing info and artwork** to use manual lookup. Cached results persist locally. For testing, run `npm test` and `npm run build`, then use [the TV checklist](TV-TESTS.md).

## Controls

| Controller | Keyboard | Action |
| --- | --- | --- |
| D-pad / left stick | Arrow keys | Move |
| A / ✕ | Enter | Play / resume / select |
| B / ○ | Esc | Back |
| X / □ | O | Game info & settings |
| Y / △ | Y or Tab | Sort & view |
| View / Create | / or just type | Search |
| LB / RB | Q / E | Previous / next shelf |
| LT / RT | Page Up / Down | A to Z jump (or page) |
| Menu / Options | M | Power menu |
| Hold Back + Start, or Guide | | Suspend the game and return to Couchbox |

## Setup on the TV PC

1. Install Node.js 22+ and Git, then:
   ```powershell
   git clone https://github.com/Langeboi/couchbox
   cd couchbox
   npm install
   npm run dist
   ```
   The installer and a portable exe end up in `release\`. (For development, `npm run dev` runs it with hot reload.)
2. **Games**: put them in `C:\ROMs\<system>`, one folder per system:

   `nes snes n64 gb gba nds 3ds gc wii wiiu switch genesis saturn dreamcast arcade ps1 ps2 ps3 psp xbox x360`

   PS3 games go in `C:\ROMs\ps3` as extracted folders (`<Game>\PS3_GAME\USRDIR\EBOOT.BIN`). Multi-disc games with an `.m3u` show once. A `.png`/`.jpg` with the same name as the game file is used as its cover when there's no IGDB art.
3. **Emulators**: install them under `C:\Emulators` (e.g. `C:\Emulators\Dolphin-x64\Dolphin.exe`, `C:\Emulators\PCSX2\pcsx2-qt.exe`) and they're found automatically. Anything elsewhere: set the path in **Settings > Emulators**. For RetroArch systems, install the cores from RetroArch's Online Updater (`mesen`, `snes9x`, `mupen64plus_next`, `gambatte`, `mgba`, `genesis_plus_gx`, `mednafen_saturn`, `flycast`, `fbneo`).
   Configure controllers and BIOS files once in each emulator; Couchbox launches them full screen.
4. **Game info**: create a free app at [dev.twitch.tv/console](https://dev.twitch.tv/console) (category "Application Integration", OAuth redirect `http://localhost`), and paste the Client ID and a new Client Secret into **Settings > Game info**. Missing info downloads automatically by default. **Download missing game info** also starts it manually.
5. **Folders**: change the games and emulators folders in Settings if you use different ones, then **Rescan games**.

## Booting straight into Couchbox

**Recommended: start on sign-in.** Turn on **Settings > Start Couchbox when Windows starts** (off by default so trying it on another PC does not change anything). Pair it with automatic sign-in so the PC goes straight from power-on to Couchbox:
run `netplwiz`, untick *Users must enter a user name and password*, or on Windows 11 first turn off *Settings > Accounts > Sign-in options > For improved security, only allow Windows Hello sign-in*.

**Advanced: replace the shell.** Couchbox becomes the shell for your user, with no desktop or taskbar behind it:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\enable-shell-mode.ps1 -Exe "$env:LOCALAPPDATA\Programs\Couchbox\Couchbox.exe"
```
Undo with `scripts\disable-shell-mode.ps1`. In shell mode, "Exit to Windows desktop" only opens an Explorer window, so for a full desktop run the disable script and sign out. Ctrl+Alt+Del > Task Manager always works as an escape hatch.

## Profiles and saves

With more than one profile (or NAS sync on), Couchbox gives each profile its own saves. It moves each emulator's save folders (memory cards, save states, NAND saves) into `%APPDATA%\Couchbox\profiles\<profile>\saves\` and leaves a directory junction in the original place pointing at whoever is playing. Emulators don't notice anything. RetroArch gets its save folders per launch instead.

- The first time a save folder is moved, a copy is kept in `%APPDATA%\Couchbox\save-backups\`.
- Supported: Dolphin, PCSX2, DuckStation, PPSSPP, RPCS3, Cemu, Ryujinx, Eden, Citron, Azahar, Xenia, RetroArch. melonDS (saves next to the game) and xemu (saves in the HDD image) stay shared.
- Portable installs are detected by their marker file. If an emulator keeps saves somewhere else, set `saveDirs.<emulator>` in `config.json` to a list of folders.
- Turning "Separate saves" off puts the active profile's saves back as normal folders.

## NAS sync

Set **Settings > NAS folder** to a share such as `\\nas\games\couchbox` (or a mapped drive) and turn sync on. Couchbox syncs every profile's saves, playtime and favorites at startup, after each game, every 15 minutes, and before restart / shut down. It skips syncing while a game is running.

Newest file wins, nothing is ever deleted, and the previous 5 versions of every overwritten file are kept in a `.versions` folder on each side. Several PCs can share the same NAS folder.

## Seamless launching

Every emulator is started with its full screen and no-menu flags, and Couchbox keeps its own loading screen above everything until the game's window is up and covers the screen (up to 25 seconds, for shader compiles). So the emulator's window, game list or menus are never seen. The same cover is shown while a game is saving and closing.

One-time settings inside the emulators that help:

- **PCSX2**: turn off *Settings > Interface > Confirm Shutdown*.
- **DuckStation**: turn off *Settings > Interface > Confirm Power Off*.
- **RPCS3**: turn on *Settings > GUI > Start games in fullscreen mode* (backup for the `--fullscreen` flag) and turn off *Show exit game confirmation*.
- **Ryujinx / Eden / Citron**: turn off *Confirm before closing* / *Confirm exit* if your version has it.

A confirmation prompt would sit behind Couchbox's closing screen; after 12 seconds Couchbox closes the emulator anyway, which skips its resume save.

## Per-emulator notes

| System | Emulator | Launch | Internal resolution from Couchbox |
| --- | --- | --- | --- |
| GameCube / Wii | Dolphin | `-b -e`, full screen, no stop confirmation | Yes (1x to 8x) |
| PS2 | PCSX2 | `-batch -nogui -fullscreen` | Set per game in PCSX2 |
| PS1 | DuckStation | `-batch -nogui -fullscreen` | Set per game in DuckStation |
| PS3 | RPCS3 | `--no-gui --fullscreen` | Set per game in RPCS3 (custom config) |
| PSP | PPSSPP | `--fullscreen --pause-menu-exit` | In PPSSPP |
| Wii U | Cemu | `-f -g` | Graphic packs in Cemu |
| Switch | Ryujinx / Eden / Citron | full screen flag | In the emulator |
| Retro systems | RetroArch | `-f -L core` | Core options |

The "TV output mode" setting works for every emulator because it changes the Windows display mode, not the emulator.

Command lines can be changed in `%APPDATA%\Couchbox\config.json` under `emulators.<id>.args` (placeholders `{rom}`, `{core}`, `{scale}`, `{romdir}`).

## Where data lives

`%APPDATA%\Couchbox\`: `config.json` (settings and per-game options), `library.json` (scanned games), `metadata.json` + `media\` (IGDB cache), `playtime.json`.

## Preview in a browser

`npm run web` serves the UI with sample games at http://localhost:5173, handy for working on the design without Windows.
