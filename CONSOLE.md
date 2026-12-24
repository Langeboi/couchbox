# Couchbox on the living-room PC

This Windows 11 x64 test build includes five emulators. HDMI-CEC is excluded.

[Download the Windows test installer](https://github.com/Langeboi/couchbox/actions/runs/51388340211/artifacts/17685659257) while signed in to GitHub. The [Windows build](https://github.com/Langeboi/couchbox/actions/runs/51388340211) at `fac5874` passed 83 Rust tests and verified all 847 packaged emulator files after extraction.

Check the extracted executable in PowerShell with `Get-FileHash .\Couchbox_0.7.0_x64-setup.exe -Algorithm SHA256`. The expected SHA-256 is `a4444ece6f1ad138a6b7426371f41fe175f5f89fa3acdf64c27cd39512013f5a`.

## Install

1. Save in-game, close all sessions and back up your profiles, emulator data, RPCS3 dev_hdd0 and Cemu mlc01. This installer shares the application name and data location of existing Couchbox installations.
2. Extract the GitHub artifact and run `Couchbox_0.7.0_x64-setup.exe`. The emulator files are inside the installer. Existing explicit paths and copies in your emulator root have priority. Check **Settings → Emulators** after installation.
3. Put your own games in the corresponding subfolders under the configured ROM root, normally `C:\ROMs`. Rescan. The installer does not include games, keys, firmware or BIOS files.
4. Open **Game info → Game controls → Open emulator settings** to complete setup for each platform. Close the emulator before starting a game. Choose the RTX 3080 and Vulkan where supported, configure controllers and check audio.

| Library | Subfolder | Installed program | Notes |
| --- | --- | --- | --- |
| Switch | switch | managed-zen2/Eden/eden.exe | [Eden](SWITCH.md) |
| Switch 2 | switch2 | managed-zen2/Lichiibox/Lichiibox.exe | [Lichiibox](SWITCH.md) |
| PS2 | ps2 | managed/PCSX2/pcsx2-qt.exe | [PCSX2](PCSX2.md) |
| PS3 | ps3 | managed/RPCS3/rpcs3.exe | [RPCS3](integrations/rpcs3/README.md) |
| Wii U | wiiu | managed/Cemu/Cemu.exe | [Official Cemu 2.6](https://github.com/cemu-project/Cemu/tree/v2.6) |

Keep the two Switch folders separate. File extensions alone cannot identify the generation. Automatic selection of the two Zen 2 builds requires a Ryzen 7 3700X with AVX2. Cemu is the unmodified upstream x64 release. It launches fullscreen with `-f -g` and accepts WUA, WUD, WUX and RPX library entries. Set up the Wii U GamePad in Cemu. Keep the default MLC location for Couchbox profile saves. Custom paths need separate verification.

## From the sofa

- **Home → press the right stick or F8** opens Console center. You can also use Settings or the Guide. Select a session to resume. The working set in MiB covers the emulator process tree and may count shared pages more than once.
- **Game info → Game controls** lets you pin a game, change performance settings or manage packs. The five bundled emulators already have protection against automatic slot eviction. Pinning also protects other emulator sessions. Save and close protected sessions manually. Couchbox blocks additional emulator launches below the RAM reserve, initially 2048 MiB, when Quick Resume is active and a session already exists.
- **Guide** provides audio, controllers, performance, game controls and return or close actions. The game window can supply a small in-memory preview on the way Home. Some GPU surfaces return blank frames. Cover art is the fallback.
- **Power** requires a second local confirmation. Sleep and Hibernate rely on Windows support. Enable Resume after sleep to return to the most recently suspended game after a successful Couchbox sleep or hibernate request. Test with saved progress first. An interrupted entry offers to reopen the game from available saves after an unexpected frontend exit. Dismiss it with X. Only PCSX2 has optional persistent resume among these five. Do not rely on RAM sessions across exit, reboot or a driver reset.
- **Controllers** tests buttons, sticks, rumble and trigger feedback where the browser and driver support them. Console center changes the active menu controller, navigation threshold and confirm/back mapping. Guide mappings can vary by game. Bluetooth opens Windows pairing. Low-battery reporting uses XInput. Configure player order, motion controls and gameplay mappings inside each emulator.

## 4K TV and performance

Set Windows to 3840 × 2160 at 120 Hz and verify VRR on the TV. Start with **Original**. Quality, Balanced and Performance target up to 2160p, 1440p and 1080p respectively, preserving aspect ratio and at least the current refresh rate. Unsupported modes fall back to the desktop. Supported RPCS3 builds request 300%, 200% and 100% internal scale, subject to game compatibility. Custom retains current values for manual tuning. Other emulators without scale control need internal settings selected in their own UI. A 120 Hz signal does not change a game's native speed.

Enable Benchmark in Game controls to turn on performance readings. Play the same demanding section for each profile and reopen the controls. The report uses 10 to 60 recent samples, including the 95th percentile of sampled frame times when available. Temperature, VRAM and CPU/GPU recommendations are heuristics. Frame timing may need Windows Performance Log Users permission. Couchbox does not change clocks, power limits or driver settings.

## Packs

Close the emulator, including suspended sessions. Check the game release, region, installed updates and pack requirements yourself. Use **Detect ID from game** to read an unambiguous ID from the filename or Wii U RPX metadata. Verify the suggestion or enter the ID from the emulator.

| Platform | Supported path |
| --- | --- |
| Wii U | Download the pinned [community pack release 991](https://github.com/cemu-project/cemu_graphic_packs/releases/tag/Github991) and extract matching title IDs. Choose enabled presets in Cemu. Local graphic packs require matching rules.txt and supported text or shader files. |
| PS2 | Import PNG or DDS texture replacements for the correct serial. Enable texture replacement in PCSX2. |
| Switch and Switch 2 | Import supported data files inside a romfs/ directory for the correct base game ID. Each emulator uses its own load folder. |
| PS3 | Open RPCS3 from Game controls and use **Manage → Game Patches** for its own download, validation and activation. |

For a local import put one trusted ZIP in **Open mod inbox**, then select **Install local ZIP**. Limits are 128 MiB compressed, 512 MiB extracted and 5,000 entries. Duplicate paths, unsafe names, symlinks and unlisted file types are rejected. Only the Couchbox-managed pack is swapped. Toggle it off to test without it or restore its previous version. Other installed mods remain active. Older backups under CouchboxPacks consume disk space. Hash checks on the official download do not establish compatibility with every game update. Local packs are not sandboxed. Avoid untrusted content.

## Phone dashboard

On a trusted private home network, open **Console center → Pair phone** and scan the QR code. Allow Windows firewall access only for your private network. Keep the QR private. The link grants read-only access for up to an hour. Use **Disconnect phone** to revoke it. Starting a new session invalidates the old one.

The phone shows current play, machine utilization, Steam transfer phases and the scanned game library. Suspended games appear near the top. While visible, the dashboard polls every three seconds. The performance sampler can run independently of the TV overlay. Unavailable readings show a dash. Transfer percentages reflect bytes downloaded, even during later installation phases. The phone cannot send commands to Couchbox.

The listener binds to the private IPv4 address selected by Windows. VPNs or Wi-Fi client isolation may prevent access. Pairing uses a random session token and same-origin checks over plain HTTP. Anyone observing traffic on the network could obtain the token. Never expose the port to the internet.

## Validation

The private build disables the standard updater. Download the installer within the seven-day GitHub retention window. Rebuilds require the pinned emulator artifacts in scripts/bundle-all.py to remain available. Renew expired inputs with reviewed builds and their digests.

Run `npm run build` and the Windows Rust tests with the committed lockfile. With `npm run web` on localhost port 5173, run `node test/console.mjs` with CHROMIUM set to the browser executable. The phone test uses simulated HTTP responses.

On the target PC test launch, controller ownership, saves, focus, sleep and recovery on each platform. Test a pack on backed-up data, check disabling and rollback, then test pairing and revocation on the home network. Confirm timing and VRR on hardware before treating a profile as optimal.
