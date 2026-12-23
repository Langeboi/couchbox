# PlayStation 2 on Couchbox

The private Windows installer uses the official [PCSX2 2.8.2 x64 Qt release](https://github.com/PCSX2/pcsx2/releases/tag/v2.8.2).
The build script verifies its pinned SHA-256 digest and retains the original
Qt plugins, game database, GPL and third-party notices. The matching
[source](https://github.com/PCSX2/pcsx2/tree/fd9d310ccbb6b8b62c976da8886a3c8fd3a10ff3)
is recorded in build-info.txt. The emulator runs in its own process.
No BIOS, games, controller data or user saves are packaged.

## First use

1. Open managed/PCSX2/pcsx2-qt.exe under the Couchbox installation directory
   once to set up your own PS2 BIOS and controller. A manual PCSX2 path in
   Settings or an installation under the configured emulator root takes precedence.
2. Keep the default memory-card and save-state folders. In PCSX2 disable
   Confirm Shutdown for unattended closes. Enable Show Advanced Settings
   and **Save State On Shutdown** for optional disk resume. Save on memory
   cards too. Emulator updates can invalidate states.
3. Put ISO, CHD, CSO or GZ games under the ps2 library folder and rescan.
   Couchbox launches with -batch -nogui -fullscreen and passes the disc as one argument.
4. Use Home to suspend in RAM. The session keeps its memory cards and cannot
   be automatically evicted. Close it before starting a different PS2 game.
   Save before closing. A shutdown prompt left open risks a forced exit.

## Resume policy

When Quick Resume and Continue where I left off are enabled, a matching
clean exit allows a future launch to use PCSX2's -state -1 slot. This works
across a reboot after closing the game normally. The launcher observes
changes under sstates and records metadata only when exactly one resume
file changed. It keys the record by profile, executable and disc including
sizes and timestamps. PCSX2 resolves the disc's serial and CRC itself.
No save-state content is copied or deleted. See [VMManager](https://github.com/PCSX2/pcsx2/blob/v2.8.2/pcsx2/VMManager.cpp#L1387)
and [QtHost](https://github.com/PCSX2/pcsx2/blob/v2.8.2/pcsx2-qt/QtHost.cpp#L2232).

Use the default arguments, Documents/PCSX2 or an ordinary portable install.
Custom arguments skip disk resume. Redirected Documents and customized
folder locations need separate validation. Avoid running another PCSX2 instance.
For a bad state, turn off Continue where I left off and load your memory card.
The launcher consumes the resume record when the process starts to avoid
a repeated failed boot. Disable automatic resume for Hardcore achievements.

## Performance checks for the 3700X and 10 GB RTX 3080

Use the default recompilers, game fixes, normal speed and automatic CPU
scheduling first. Test Vulkan and D3D12 separately with the same game save.
Start at 3x internal resolution and try 4x and 6x on a 4K output. Check
game-specific effects and frame times before keeping an upscale. Leave
native NTSC/PAL timing intact on the 120 Hz VRR display. Avoid global
60 FPS patches or forced CPU affinity. A custom Zen 2 compiler build would
need a controlled comparison with the official binary to justify maintenance.

Check clean boot, Home and resume, normal close and reopen, separate profiles,
a removed resume file, a changed disc, controller reconnection and audio.
Use three warmed runs and compare p99 frame times and full-speed percentage.
No target hardware measurements are implied by an installer build.

## Packaging

On a Windows build machine with Python 3.11+, 7-Zip, curl and the normal
Couchbox prerequisites, run npm ci then python scripts/pcsx2_bundle.py.
For the three-emulator bundle add --pcsx2 to the command in SWITCH.md.
The normal release workflow stays unchanged. Test installers are for
private validation. Review corresponding source and redistribution
obligations before publishing. Quit all sessions before upgrades.
