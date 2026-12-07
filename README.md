# Couchbox

A controller-first, full-screen frontend for a Windows PC under the TV. Turn the PC on and Couchbox is what you see: your games across every emulator in one dark grey, console-style interface.

- **One library for all your emulators**: RetroArch, Dolphin, PCSX2, DuckStation, RPCS3, PPSSPP, Cemu, Ryujinx / Eden / Citron, Azahar, melonDS, xemu and Xenia Canary.
- **Game info**: descriptions, ratings, genres, release year, developer, cover and background art from IGDB, cached locally.
- **Per-game settings**: emulator choice, internal render resolution (Dolphin today), TV output mode (switches the TV resolution / refresh rate while the game runs and back afterwards), favorites.
- **Controllers**: connected pads with type (PlayStation / Xbox / Nintendo / generic), wired or wireless, battery level for XInput pads, and a live button tester.
- **Time played**: tracked per game automatically, with last played and session count.
- **Quit any game from the couch**: hold **Back + Start** (View + Menu, Share + Options) for 1.5 seconds.
- **Boots into Couchbox**: start on sign-in (default) or replace the Windows shell entirely.

## Controls

| Controller | Keyboard | Action |
| --- | --- | --- |
| D-pad / left stick | Arrow keys | Move |
| A / ✕ | Enter | Play / select |
| B / ○ | Esc | Back |
| X / □ or View | O | Game info & settings |
| LB / RB | Q / E | Previous / next shelf |
| Menu / Options | M | Power menu |
| Hold Back + Start | | Quit the running game |
| Guide / PS button | | Bring Couchbox to the front |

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
4. **Game info**: create a free app at [dev.twitch.tv/console](https://dev.twitch.tv/console) (category "Application Integration", OAuth redirect `http://localhost`), and paste the Client ID and a new Client Secret into **Settings > Game info**. Then pick **Download missing game info**.
5. **Folders**: change the games and emulators folders in Settings if you use different ones, then **Rescan games**.

## Booting straight into Couchbox

**Recommended: start on sign-in.** Turn on **Settings > Start Couchbox when Windows starts** (off by default so trying it on another PC does not change anything). Pair it with automatic sign-in so the PC goes straight from power-on to Couchbox:
run `netplwiz`, untick *Users must enter a user name and password*, or on Windows 11 first turn off *Settings > Accounts > Sign-in options > For improved security, only allow Windows Hello sign-in*.

**Advanced: replace the shell.** Couchbox becomes the shell for your user, with no desktop or taskbar behind it:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\enable-shell-mode.ps1 -Exe "$env:LOCALAPPDATA\Programs\Couchbox\Couchbox.exe"
```
Undo with `scripts\disable-shell-mode.ps1`. In shell mode, "Exit to Windows desktop" only opens an Explorer window, so for a full desktop run the disable script and sign out. Ctrl+Alt+Del > Task Manager always works as an escape hatch.

## Per-emulator notes

| System | Emulator | Launch | Internal resolution from Couchbox |
| --- | --- | --- | --- |
| GameCube / Wii | Dolphin | `-b -e` full screen | Yes (1x to 8x) |
| PS2 | PCSX2 | `-batch -nogui -fullscreen` | Set per game in PCSX2 |
| PS1 | DuckStation | `-batch -fullscreen` | Set per game in DuckStation |
| PS3 | RPCS3 | `--no-gui --fullscreen` | Set per game in RPCS3 (custom config) |
| PSP | PPSSPP | `--fullscreen` | In PPSSPP |
| Wii U | Cemu | `-f -g` | Graphic packs in Cemu |
| Switch | Ryujinx / Eden / Citron | full screen flag | In the emulator |
| Retro systems | RetroArch | `-f -L core` | Core options |

The "TV output mode" setting works for every emulator because it changes the Windows display mode, not the emulator.

Command lines can be changed in `%APPDATA%\Couchbox\config.json` under `emulators.<id>.args` (placeholders `{rom}`, `{core}`, `{scale}`, `{romdir}`).

## Where data lives

`%APPDATA%\Couchbox\`: `config.json` (settings and per-game options), `library.json` (scanned games), `metadata.json` + `media\` (IGDB cache), `playtime.json`.

## Preview in a browser

`npm run web` serves the UI with sample games at http://localhost:5173, handy for working on the design without Windows.
