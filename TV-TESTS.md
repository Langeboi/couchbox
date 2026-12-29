# Couchbox living room acceptance tests

Proposed test plan for Windows 11. The physical Windows and controller checks are pending. Use a standard user account, a TV, a controller and games you own. Keep a keyboard available for recovery. Record each result with the Couchbox build, launcher or emulator version, controller model, connection type and any point where you needed the keyboard.

## First milestone — from power on to a second game

1. Cold boot with the TV on. After Windows sign-in, Couchbox opens once, fullscreen on the TV. The selected tile is visible from the sofa. Turn the controller on after startup and move one tile with one D-pad press.
2. Launch an installed Steam game with Steam closed. One press starts one session. A second press during startup cannot start another. Artwork stays up while waiting. The game receives input as soon as it is ready. Couchbox stays silent and ignores navigation behind it.
3. Quit normally. Steam can stay running. Couchbox returns to the same tile and scroll position, with working controls and updated playtime. No desktop interaction is needed.
4. Launch a second game in a fullscreen emulator. Exit via the configured controller shortcut. Check the game saved normally. Reopen it and verify the save.
5. Sleep and wake the PC, turn the TV off and on, then reconnect the controller. Check focus, resolution, audio output and player order. Launch again.

## Repeat the session tests

| Source | Variation | Pass condition |
| --- | --- | --- |
| Steam | Client already running, then a title with a separate launcher | No premature return when the bootstrap process exits |
| EA app and Epic Games Store | Signed in, then signed out | Sign-in prompt is accessible. Returning or cancelling restores navigation |
| Steam title requiring EA | Both clients stay running after exit | One play session recorded. Neither client is force-closed |
| RetroArch | Missing core | Identifies the core and offers setup or Back |
| Dolphin, PCSX2, DuckStation, PPSSPP, RPCS3 | Valid game, then missing file or required firmware | Starts fullscreen when configured. Explains missing prerequisites before launch |
| Any | Simulate launch failure or crash with a test executable | No indefinite loading screen. Retry and Back work without a mouse |

## Release checks

- **Downloads.** Test queueing, an active transfer, pause, network loss, restart, verification and completion. Compare bytes and speed with the client. Never show 100% as playable before installation finishes. If progress is unavailable, show the source and a way to open its queue. Hide unsupported controls. Respect reduced motion.
- **Library.** Import two editions of a game, the same title from two stores, a multi-disc game and an ambiguous ROM filename. Preserve each launch option. Correct a bad match and rescan. Confirm overrides stick and cached art and descriptions survive offline startup.
- **Controllers.** Test USB and Bluetooth, two pads, a mid-game disconnect and unavailable battery data. Distinguish unknown charge from empty. Verify holding a direction scrolls consistently and one press never doubles under Steam Input.
- **TV interface.** At 1080p, 1440p and 4K check text, safe margins, clear focus and readable status from the sofa. Reach settings, search, downloads, sleep and exit with a controller. Back must escape every modal.
- **Recovery.** Verify Exit to desktop and disabling startup before enabling daily use. Simulate a failed app start in a test profile and confirm Windows remains accessible. Keep shell replacement off until recovery is proven.

## 0.5.0 Windows checks

- **Display selection** — extend the desktop with a 2560 × 1440 primary monitor at 125% scale and a 3840 × 2160 TV at 150% or 200%. Place the TV to the left of the monitor. Select the TV with the D-pad under Settings > Couchbox display. Confirm sharp text, full coverage, accurate refresh rate and no change to the primary display. Restart and confirm the selection. Cycle with Ctrl+Alt+D.
- **Reconnect** — disconnect the preferred TV while Home is visible and verify fallback to the primary monitor. Reconnect and verify automatic return. Repeat during sign-in with the TV disconnected.
- **Emulator output** — check that Desktop default makes no mode change. Save a supported temporary TV mode and verify the monitor stays unchanged. Suspend and check the TV returns to its normal mode. Switch Couchbox to the monitor and resume. Verify that only the monitor preference applies. Check normal exit restores the correct screen.
- **Navigation** — select a platform from the dropdown, return to Games and switch repeatedly between tiles. Watch for duplicate labels. In the control center select with left/right and adjust with up/down.

- **Boot** — verify a new installer setup launches once after sign-in. Turn off startup, reboot and verify the preference persists. Check migration from an existing setup where startup was disabled. Skip the intro with A.
- **Cinematic** — test a Steam title with cached art, a ROM with sidecar logo and background and a title without images. Navigate rapidly, then confirm the artwork matches the last title.
- **Guide** — open from a fullscreen emulator, mute and unmute at low volume, switch between the TV and headset, inspect Controllers and return to play. Repeat with a paused PC game. Check that the PC game stays open. Confirm Back + Start still returns Home.
- **Downloads** — start a first install and an update. Check that both show Steam's artwork, that the widget on Home appears within ten seconds, opens this page and leaves when the queue is empty. Observe Steam bytes and throughput across pause, resume, install and completion. Interrupt a drive connection and check for false completion notices. Pause the artwork batch, prioritize another game, resume, then cancel with confirmation.
- **Updates** — on a test PC install a previous compatible build and publish a newer test release in a test repository configured in the build. Verify download progress and that closing the app alone never installs it. With an emulator suspended verify restart is refused. Finish the game and confirm restart. Verify the upgraded version, settings, library and saves.

## 0.6.0 Smart Launch on Windows

Use a test title with a settings launcher, a windowed game and a game that opens directly in fullscreen. Keep a keyboard nearby. If Steam Input already emulates a mouse, disable one of the two mappings for the test.

1. In Game info, choose Smart Launch. Switch Startup to Show launcher, choose a specific display and restart Couchbox. Verify those choices persist for that game alone.
2. Launch from Steam with a supported automatic skip option. Confirm the client's launch prompt if present. Repeat with Show launcher. Verify the setup screen is reachable, including when a second monitor is connected. Test adding and clearing a supported Steam flag. Check that Epic and EA launch through their own clients.
3. On XInput and then a Sony pad, move the pointer with the left stick, scroll with the right, and test both clicks. Open the Windows keyboard with △ / Y. Type into a harmless field and close the keyboard. Switch to an unrelated window and verify the pad cannot click it. Test a disconnected controller and re-pair.
4. Leave the setup screen open for two minutes. Start the game, allowing a gap of more than five seconds. Verify the mouse mapping stops, the game has focus and launcher time is excluded. Confirm playtime survives Alt+Tab. Exit normally and verify Home returns even if the launcher stays open.
5. In a windowed game, open the Guide and select Use controller mouse. Confirm □ / X or Guide > Mark as playing ends the mapping. Return with Options / Menu during launcher mode. Verify the launcher stays open. Check Ctrl+Alt+H as a keyboard fallback.
6. Try Follow Couchbox, Game default, and individual 4K and 1440p screens. Test borderless fullscreen on a supported windowed game. Check that Windows primary display and desktop resolution remain unchanged.
7. With the game client signed out, check that sign-in and other required prompts remain accessible. Cancel the launch and verify Home recovery. Check that an elevated dialog is never clicked automatically.

## 0.7.0 Rust version on Windows

Couchbox was rewritten, so repeat the sections above. An automated Windows check covers starting, launching a stand-in game, the Guide, closing, play time and profiles. It has no TV, controller, store clients or real emulators.

1. Install over 0.6.0. Verify one Couchbox remains in Installed apps and the Start menu. Check settings, profiles, play time, favorites, artwork and saves. Choose the TV again and restart to confirm it sticks.
2. Check that start at sign-in opens the new version once.
3. Open the Guide with the controller from two real emulators. Verify picture and sound resume after five minutes suspended.
4. Change volume and switch output between the TV and a headset.
5. With two profiles, play the same emulator game in each. Verify each keeps its own save and that both survive a NAS sync.
6. If anything fails, attach `%APPDATA%\Couchbox\couchbox.log`.

## PC ports on Windows

An automated Windows check covers a stand-in port made of two programs. Use a real port for these.

1. Set **Settings > PC ports folder** and rescan. Verify the port is on Home with artwork and starts with a controller.
2. In 007: Everything or Nothing, start a driving mission from the on-foot game and return. Verify Couchbox never appears in between and that play time covers both.
3. With two profiles, save in each. Verify each profile only sees its own saves, also after a NAS sync.
4. Hold Back + Start during play. Verify Couchbox comes forward, refuses to switch profile, and that selecting the port returns to the same game.
5. Quit from the game's menu. Verify Couchbox returns.

## Performance overlay on Windows

An automated Windows check covers the three styles over a stand-in Direct3D 11 game. It has no graphics card.

1. In the control center choose Allow FPS reading, accept the Windows prompt, sign out and back in. Verify FPS appears.
2. Turn on Bar in one Direct3D, one Vulkan and one OpenGL emulator, and in a borderless PC game. Compare FPS with the emulator's or Steam's own counter.
3. Compare GPU load, GPU temperature and VRAM with Task Manager.
4. Check every corner and size on the 4K TV and the 1440p monitor. Verify the game keeps controller, mouse and keyboard input.
5. Play for ten minutes with the overlay on and off. Watch for lower FPS, stutter or lost variable refresh rate.
6. Alt+Tab out, open the Guide, and close the game. Verify the overlay disappears each time.

## Button prompts on Windows

1. On Home, alternate between a controller button, a key and the mouse. Verify the prompts change at once each time and the pointer hides while the controller is in use.
2. Do the same with an Xbox and a PlayStation controller connected together. Verify the prompts match the one pressed last.
3. Use only the controller to start a game, open and close the Guide, and return Home. Verify the prompts never change to keys by themselves.
4. With only a mouse, open every icon in the top bar and return with a right click. Select a game, start it with a second click, and return Home.
5. Rest the pointer on a list, then scroll the list with a controller. Verify the highlight stays with the controller.
