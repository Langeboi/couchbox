# Couchbox

[Five-emulator Windows installer, Console center and phone setup](CONSOLE.md)

[Switch and Switch 2 setup, bundled installer and validation](SWITCH.md)
[PlayStation 2 setup and Quick Resume](PCSX2.md)


A controller-first, full-screen frontend for a Windows PC under the TV. Turn the PC on and Couchbox is what you see: your installed PC games and emulator library on one console-style Home screen.

- **One library for all your emulators**: RetroArch, Dolphin, PCSX2, DuckStation, RPCS3, PPSSPP, Cemu, Ryujinx / Eden / Citron, Azahar, melonDS, xemu and Xenia Canary.
- **Game info**: descriptions, ratings, genres, release year, developer, cover and background art from IGDB, cached locally.
- **Per-game settings**: emulator choice, internal render resolution (Dolphin today), temporary output resolution and refresh rate per screen, favorites.
- **Controllers**: connected pads with type (PlayStation / Xbox / Nintendo / generic), wired or wireless, battery level for XInput pads, and a live button tester.
- **Time played**: tracked per game automatically, with last played and session count.
- **Cinematic Home** uses background art, a game logo or title, and a horizontal shelf. Press △ or Y to choose Cinematic, Carousel or Grid. Press Up to reach Platforms and filter by emulator system or store.
- **Guide** lets you change system volume, mute, select a playback device, check controllers and return to a game.
- **Downloads** shows each game's artwork filling with color as it arrives. A widget on Home shows the current download. It tracks Steam progress and estimated throughput, manages the artwork queue and announces completion.
- **Sort & search**: sort by name, recently played, most played, rating, year, recently added or system; search with an on-screen keyboard; A to Z jump with LT/RT.
- **Quick Resume**: hold **Back + Start** (View + Menu, Create + Options) to suspend an emulator in memory and go back to Couchbox. Up to 3 games stay suspended; pick one to continue instantly. RetroArch and DuckStation also save a resume state on close and continue from it next time, even after a reboot.
- **Profiles**: "Who's playing?" at startup; each profile has its own playtime, favorites and saves.
- **NAS sync**: saves and playtime for every profile are synced with a NAS folder, with old versions kept.
- **Boots into Couchbox**: fresh installer setups launch at Windows sign-in. Existing settings are preserved.

## Install and start

Run `Couchbox-Setup-0.7.0.exe` on Windows 10 or 11 x64. It installs for your account only, needs no administrator rights and is unsigned. Couchbox draws its interface with the WebView2 runtime that comes with Windows. The installer fetches it if it is missing.

**Coming from 0.6.0 or older:** close Couchbox, then run the new installer. It removes the old copy and leaves `%APPDATA%\Couchbox` alone, so settings, profiles, play time, artwork and saves carry over. Back up that folder first if you want a way back. Choose your TV once more under **Settings > Couchbox display**, and set any per-screen output overrides again, because screens are now identified differently. The old version cannot update itself to this one.

Couchbox runs fullscreen at sign-in by default on a fresh installer setup. Check **Settings > Start Couchbox when Windows starts** if you used an earlier build. This leaves your Windows account and desktop settings alone. Press any mapped button to skip the boot animation or disable it in Settings. The animation also respects reduced motion.

## Using a 4K TV and a 1440p monitor

1. In Windows Display settings choose **Extend these displays**. Set the TV to **3840 × 2160** and the monitor to **2560 × 1440**. Each screen can use its own Windows scale and refresh rate.
2. Open **Settings > Couchbox display**. Press Left or Right to choose the TV, monitor or Windows primary display. Couchbox runs fullscreen at the selected desktop resolution. The interface scales with the viewport, including when you move between screens with different Windows scale settings.
3. Couchbox remembers your choice at sign-in. While Home is visible, **Ctrl+Alt+D** cycles screens and saves the new selection. If Windows reports the chosen display disconnected, Couchbox temporarily uses the primary display and switches back on reconnection.

The display picker moves Couchbox and leaves the Windows primary display unchanged. Some games and emulators choose their own output monitor. Select the same display in their video settings if needed. Mirrored displays share a desktop mode and can limit available resolutions.

## Guide and artwork

Press the XInput Guide button or Ctrl+Alt+G in a game. On Home you can also press Menu or M. Move left or right along the control center, then up or down to adjust volume or cycle outputs. Press ✕ or A on Volume to toggle mute. Output changes affect Windows console and multimedia playback. Voice communications keep their own routing. Some games require a restart to pick up a new device. Windows Game Bar or Steam Input may intercept the Guide button.

Emulators suspend while the Guide is open. ○ or B returns to play, and Close game asks for confirmation. **Pause PC games first** because they keep running and may receive input. B hides Couchbox again. Stop tracking leaves the PC game open. Controller detection and battery availability depend on the driver.

Cinematic Home reads IGDB artwork, cached Steam library backgrounds and logos. New IGDB lookups request high-resolution backgrounds first, then fall back to 1080p. Use Refresh game info for existing titles. Image detail depends on the source. For a ROM called `Orbit.iso`, place `Orbit.hero.jpg` and `Orbit.logo.png` next to it and rescan. PNG, JPG, JPEG and WebP work. Without a logo the title is rendered as text. Without a background Couchbox uses a blue wave drawn at the current resolution.

## Performance overlay

Open the control center in a game, move to **Performance overlay** and press Up or Down to choose **Bar**, **Detailed**, **FPS only** or **Off**. Press ✕ or A to change its corner, size and what the bar shows. The overlay is off until you choose a style, and nothing is measured while it is off.

- **FPS needs a permission once.** Windows only lets members of its Performance Log Users group read frame timing. Choose **Allow FPS reading** in the Customize panel, answer the Windows prompt with a mouse or keyboard, then sign out of Windows and back in. The other readings work without it.
- **Use borderless or windowed mode.** Windows cannot draw anything above a game in exclusive fullscreen.
- **Emulators** report the frames they send to the screen, which can be more than the original game draws.
- GPU temperature depends on the graphics driver. CPU temperature is left out because it needs a kernel driver, which some anti-cheat systems block.

Couchbox reads frame timing from Windows event tracing, like PresentMon, and draws in a window of its own. It loads nothing into the game. An anti-cheat system can still object to any overlay, so turn it off if a game complains.

## PC games and downloads

Sign in to your game launchers and finish any first-run prompts. Couchbox refreshes installed PC games at startup. Use **Settings > Rescan games** after installing or removing games.

| Source | How it works | Limits |
| --- | --- | --- |
| Steam | Reads the Steam registry location, libraryfolders.vdf and installed app manifests across libraries. Uses local portrait art when available. | Set the folder containing Steam.exe in Settings if detection fails. Some tools also have manifests. |
| Epic Games | Reads completed installations from EpicGamesLauncher manifests in ProgramData. | Games without a launch executable in the manifest are skipped. |
| EA app (experimental) | Looks for Origin Games registry entries, and for `__Installer\installerdata.xml` in EA game folders (from Windows' installed programs and the `EA Games` folders). Uses the EA launch protocol. | Missing or obsolete offer IDs can prevent discovery or launch. For a known offer ID, add an entry like the one below to config.json. |
| Rockstar Games (experimental) | Reads `HKLM\SOFTWARE\WOW6432Node\Rockstar Games` and starts the title's own bootstrapper (for example `PlayGTAV.exe` or `PlayRDR2.exe`), which hands over to the Rockstar Games Launcher. | Only titles with a known bootstrapper are listed. A Rockstar game bought on Steam or Epic appears once, under that store. |

| PC ports | Looks for a `couchbox.json` in your PC ports folder and starts the program it names. See [PC ports](#pc-ports). | The port has to include that file. |

With Couchbox closed, merge this property into `%APPDATA%\Couchbox\config.json`, substituting your actual title, folder and offer ID.

```json
{
  "eaGames": [
    { "name": "Example", "folder": "D:\\EA Games\\Example", "offerId": "Origin.OFR:12345" }
  ]
}
```

### Smart Launch for PC games

Open a PC game's **Game info** with **□ / X** or **O**, then select **Smart Launch**. Changes are saved for that title on this PC. Select **Play** to use them on the next launch. Games keep their own saves and launcher accounts. Quick Resume, per-profile save redirection and temporary desktop mode changes apply to emulators.

- **Startup** keeps the artwork visible while the game starts and reveals detected setup windows. For the Steam versions of Cyberpunk 2077 and The Witcher 3, Couchbox requests `--launcher-skip`. For Baldur's Gate 3 it requests `--skip-launcher`. Steam can ask for confirmation, and game updates can change which flags work. Choose **Show launcher** to omit the automatic flag and reveal the first windowed setup screen. This cannot force a game to provide a launcher it no longer has.
- **Controller mouse** defaults to Automatic. Turn it off if Steam Input or another utility already maps your pad to a mouse.
- **Preferred display** defaults to the game's choice. Choose **Follow Couchbox** or a specific monitor to request that location for the game's own setup and play windows. An unavailable display falls back to the primary display. Store clients retain their own placement.
- **Borderless fullscreen** is optional. It requests a borderless window sized to the monitor after gameplay is detected. Some games override or remember window changes. Exclusive fullscreen, elevated games and protected windows can ignore these requests.
- **Steam launch options** accepts up to 200 characters of simple game flags, for example `-windowed -width 2560`, when supported by the game. Clear and save to remove them. Custom flags are still passed in Show launcher mode. Keep conflicting options out of the game's Steam properties. Configure EA and Epic arguments in their clients. Couchbox always opens these games through the store and never accepts a custom command or executable here.

#### Controller mouse

Couchbox looks for an XInput controller first, then a Sony controller exposed by the Windows joystick driver. The first compatible controller handles mouse mode. Support varies by driver and connection. The keyboard button opens the Windows on-screen keyboard. Move and click with the controller to type, then close that keyboard when finished.

| In a recognized launcher | Action |
| --- | --- |
| Left stick / right stick | Move the pointer / scroll |
| ✕ / A | Left click |
| ○ / B | Right click |
| △ / Y | Open the Windows keyboard |
| □ / X | Mark this game window as playing and end mouse mode |
| Options / Menu | Return Home and leave the launcher running |

Mouse clicks are limited to the active launcher and Windows keyboard. You still handle sign-in, updates, consent and purchase prompts. Some dialogs, including Windows elevation prompts, may require a physical keyboard or mouse. Couchbox does not intercept game input, so a launcher with native pad support may also react to the same button.

If Couchbox mistakes a setup window for the game, open **Guide** with the XInput Guide button or **Ctrl+Alt+G** and choose **Use controller mouse**. That corrects the current window and restarts the play timer when the game appears. If the opposite happens, use **Mark as playing** in the Guide or press **□ / X** in the launcher. Store windows cannot be marked as gameplay. Press **Ctrl+Alt+H** or hold **Back + Start** on XInput to stop tracking and return without closing the game.

#### What the observer tracks

Couchbox watches visible windows in the installation folder and recognizes common store prompts. It uses window size, class, title, process name and time on screen to distinguish a splash, setup window and game. If it cannot identify a prompt, the startup artwork steps aside after eight seconds. Show launcher shortens that fallback to 1.5 seconds. After a setup window disappears, the observer allows 45 seconds for the game to take over. If no window appears at all it stops waiting after 90 seconds. Foreground store prompts can extend that wait.

Playtime starts when the game window is detected. A minimized game remains tracked. After the game window disappears, the observer waits six seconds for a replacement window, then returns to Couchbox even if the original launcher remains. A long loading gap, a different installation directory or a custom launcher can defeat detection. The observer never closes a PC game or store.

For development, run `npm test`. On Windows it also runs the tracker against real test windows. Use the [TV checklist](TV-TESTS.md) to verify native behavior.


### PC ports

A PC port is a game that runs from its own folder, without a store, such as a native port of a console game. Couchbox lists every port that has a `couchbox.json` next to its program.

1. Set **Settings > PC ports folder** to the folder that holds your ports. The default is `C:\Ports`. Couchbox looks up to four folders deep, so a port you build yourself can stay in its build folder.
2. Choose **Rescan games**. The port appears on Home, under **PC ports**.

```json
{
  "id": "my-port",
  "name": "My Port",
  "exe": "MyPort.exe",
  "programs": ["Level2.exe"],
  "saves": ["saves"],
  "cover": "cover.jpg",
  "hero": "background.jpg",
  "logo": "logo.png",
  "igdbPlatform": 11
}
```

- `id`, `name` and `exe` are required. Play time and saves are stored under the `id` (lowercase letters, digits and dashes), so never change it.
- `programs` lists other programs in the same folder that the game switches to. Play time counts all of them as one session.
- `saves` lists save folders inside the port's folder. They follow the profile and sync with the NAS, like an emulator's saves. Settings and anything else outside those folders are shared by all profiles.
- `igdbPlatform` is the IGDB platform to look the game up on, for example 11 for the original Xbox. Pictures from IGDB are used first and the port's own when there are none.
- Everything named here must be inside the port's folder. A port can't pass arguments or start anything else.

Going Home leaves a port running, like any PC game. Select it again to go back to it. While it is open, Couchbox doesn't switch profile or sync with the NAS, because the game is still using its saves.

### Downloads

Choose the **down arrow** in the top bar, or the download widget on Home. The widget appears while something is downloading: go down to the buttons and right past the last one, then press A. Up/down moves through the queue and LT/RT jumps six places. B returns.

- Select the active IGDB batch and press A to pause or resume, or X then A to cancel. Changes take effect after the current game. Select a waiting title and press A to download it next. Completed art stays cached. Future automatic scans can requeue missing titles.
- Select a Steam transfer and press A to open Steam's Downloads page for controls. Couchbox reads local manifests every two seconds while Home or this page shows a download and every 30 seconds in the background. The graph needs two different byte counts. Estimates can lag or jump. Completion requires an observed transfer followed by a fully installed state. Fast downloads between scans can be missed. Notifications wait until you return to Couchbox.
- Epic and EA download progress is unavailable. The network indicator reports OS connectivity, which does not guarantee internet access.

With Twitch credentials configured, missing titles are sent to IGDB automatically on startup and rescan. Turn off **Automatically fetch missing info and artwork** to use manual lookup. Cached results persist locally. 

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
| Menu / Options on Home | M | Open Guide |
| XInput Guide | Ctrl+Alt+G | Toggle Guide from a game |
| Hold Back + Start | | Return Home from a game |
| Power icon in the top bar | | Sleep, restart, shut down or exit |

Button prompts follow whatever you used last. Press a controller button and they show that controller's buttons. Press a key or move the mouse and they show keys, and the pointer appears.

Everything also works with a mouse:

- Point at a menu item or button to highlight it, and click to press it.
- Click a game to select it, then click it again to play. Double-clicking plays it right away.
- Turn the wheel over the games to move through them, and over the volume in the Guide to change it.
- Click ‹ or › to step through a setting, and click the button prompts to use them.
- Right-click to go back, or click next to a panel to close it.

## Updates from GitHub Releases

Windows installer builds check Langeboi/couchbox for stable updates shortly after startup and every six hours. **Settings > Automatically download Couchbox updates** disables background checks when switched off. To check manually use **Check for updates**. When ready choose **Restart and install update**. Close all games including suspended sessions, finish or cancel artwork downloads and let NAS sync finish first. Development builds require manual updates.

The updater needs a published GitHub release newer than the running app. Each release needs the installer and the `latest.json` built with it. Never mix files from different builds. The updater checks the installer against the SHA-512 in `latest.json`. These unsigned builds rely on the security of the GitHub repository and release account.

For maintainers, the Windows workflow prepares a draft release when a stable tag matching the package version is pushed, for example `v0.4.1` for `0.4.1`. Review the assets and test on Windows before publishing. Drafts are invisible to the updater. Every push to `main` and every pull request also runs the tests on Linux and Windows, builds the installer, and plays a stand-in game in the finished app on Windows. The installer is attached to each run as `Couchbox-Setup`.

## Building from source and adding games

Couchbox is a Rust program (`src-tauri\`) built with [Tauri](https://tauri.app). The interface is React (`src\`).

1. Install Node.js 24, Git, [Rust](https://rustup.rs) and the Visual Studio C++ Build Tools, then:
   ```powershell
   git clone https://github.com/Langeboi/couchbox
   cd couchbox
   npm ci
   npm run dist
   ```
   The installer ends up in `src-tauri\target\release\bundle\nsis\`. (For development, `npm run dev` runs it with hot reload.)
2. **Games**: put them in `C:\ROMs\<system>`, one folder per system:

   `nes snes n64 gb gba nds 3ds gc wii wiiu switch switch2 genesis saturn dreamcast arcade ps1 ps2 ps3 psp xbox x360`

   PS3 games go in `C:\ROMs\ps3` as extracted folders (`<Game>\PS3_GAME\USRDIR\EBOOT.BIN`). Multi-disc games with an `.m3u` show once. A `.png`/`.jpg` with the same name as the game file is used as its cover when there's no IGDB art.
3. **Emulators**: install them under `C:\Emulators` (e.g. `C:\Emulators\Dolphin-x64\Dolphin.exe`, `C:\Emulators\PCSX2\pcsx2-qt.exe`) and they're found automatically. Anything elsewhere: set the path in **Settings > Emulators**. For RetroArch systems, install the cores from RetroArch's Online Updater (`mesen`, `snes9x`, `mupen64plus_next`, `gambatte`, `mgba`, `genesis_plus_gx`, `mednafen_saturn`, `flycast`, `fbneo`).
   Configure controllers and BIOS files once in each emulator; Couchbox launches them full screen.
4. **Game info**: create a free app at [dev.twitch.tv/console](https://dev.twitch.tv/console) (category "Application Integration", OAuth redirect `http://localhost`), and paste the Client ID and a new Client Secret into **Settings > Game info**. Missing info downloads automatically by default. **Download missing game info** also starts it manually.
5. **Folders**: change the games and emulators folders in Settings if you use different ones, then **Rescan games**.

## Booting straight into Couchbox

**Recommended** — keep the default Windows shell and turn on start at sign-in. Test sleep, wake, controller reconnect and the exit to desktop option on the actual TV before considering shell mode.

**Advanced: replace the shell.** Couchbox becomes the shell for your user, with no desktop or taskbar behind it:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\enable-shell-mode.ps1 -Exe "$env:LOCALAPPDATA\Couchbox\Couchbox.exe"
```
Undo with `scripts\disable-shell-mode.ps1`. In shell mode, "Exit to Windows desktop" only opens an Explorer window, so for a full desktop run the disable script and sign out. Ctrl+Alt+Del > Task Manager always works as an escape hatch.

## Profiles and saves

With more than one profile (or NAS sync on), Couchbox gives each profile its own saves. It moves each emulator's save folders (memory cards, save states, NAND saves) into `%APPDATA%\Couchbox\profiles\<profile>\saves\` and leaves a directory junction in the original place pointing at whoever is playing. Emulators don't notice anything. RetroArch gets its save folders per launch instead.

- The first time a save folder is moved, a copy is kept in `%APPDATA%\Couchbox\save-backups\`.
- Supported: Dolphin, PCSX2, DuckStation, PPSSPP, RPCS3, Cemu, Ryujinx, Eden, Citron, Azahar, Xenia, RetroArch. melonDS (saves next to the game) and xemu (saves in the HDD image) stay shared.
- [PC ports](#pc-ports) that list their save folders are included. A port doesn't start if its saves can't be switched to the active profile.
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
| Switch | Eden | -f -g | In the emulator |
| Switch 2 | Lichiibox | -f -g | In the emulator |
| Retro systems | RetroArch | `-f -L core` | Core options |

In Game info, **Emulator output > Desktop default** leaves the desktop resolution and refresh rate alone. An override applies temporarily to the chosen display while the emulator runs. Couchbox requests the saved Windows mode again on suspension or exit. Each game keeps separate overrides for the monitor and TV. Older single-screen overrides still apply to the primary display until you select a new value for that screen. Internal rendering resolution remains an emulator setting.

Command lines can be changed in `%APPDATA%\Couchbox\config.json` under `emulators.<id>.args` (placeholders `{rom}`, `{core}`, `{scale}`, `{romdir}`).

## Where data lives

`%APPDATA%\Couchbox\`: `config.json` (settings and per-game options), `library.json` (scanned games), `metadata.json` + `media\` (IGDB cache), `profiles\` (play time, favorites and saves per profile), `couchbox.log` (what went wrong, if anything did). A settings file that cannot be read is kept as `*.damaged.json`.

## Preview in a browser

`npm run web` serves the UI with sample games at http://localhost:5173, handy for working on the design without Windows.
