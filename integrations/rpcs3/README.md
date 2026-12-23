# RPCS3 for Couchbox

This experimental Windows fork uses the [upstream RPCS3 source](https://github.com/RPCS3/rpcs3/tree/717274790b958e4383e6311b86243d21d65ba390).
The revision file and patch reproduce the emulator changes without duplicating
upstream history. Apply with git apply at the pinned commit before following
upstream's Windows build instructions. The workflow supplies Qt, Vulkan, LLVM
and submodules. Keep the upstream license and corresponding source with the build.

## Install and configure

The RPCS3 workflow builds a private PCSX2 + RPCS3 Couchbox installer. The
standalone emulator artifact also works under the emulator root in RPCS3/.
Keep the whole directory together, including couchbox-api-v1.txt. Explicit
paths and the configured emulator root take priority over bundled copies.

Run managed/RPCS3/rpcs3.exe once from the installation directory. Install
official PS3 system software, set up your controller, choose Vulkan on the
RTX 3080, and turn off exit confirmation for controller-only shutdown.
No firmware, games or account files are supplied. Close all sessions and
back up dev_hdd0 and configuration before changing builds. The existing
Couchbox save manager assumes RPCS3 user 00000001 and the default VFS layout.
Use the normal PS3 ROM folder and rescan after adding game folders.

## Session behavior

- Launch uses --no-gui --fullscreen and one game path. Stock RPCS3 remains
  usable. Only installations with the capability marker expose scaling.
- Choose RPCS3 default or 100–300% internal scale from Game Detail. For
  720p content, 150% targets 1080p and 300% targets 2160p. Strict rendering
  mode keeps the game's own settings. Changing scale requires a new boot.
  The fork uses COUCHBOX_RPCS3_SCALE for the session, without editing YAML.
- COUCHBOX_RPCS3_SESSION=1 enables immediate focus-loss pause in no-GUI
  mode. Couchbox minimizes, waits 350 ms, then freezes the process tree.
  RPCS3 normally delays its pause by one second. The fork reuses RPCS3's
  ownership checks to avoid resuming a manually paused or replaced game.
  There is no pause acknowledgement or guarantee of idle disk writes.
- Only one live RPCS3 instance is allowed through the launcher. Save and
  close it to start a second PS3 game. Home keeps a session in RAM and
  excludes it from automatic slot eviction. Reboot and exit lose that
  session. There is no automatic persistent PS3 save state.

## Hardware checks still required

On the target PC, start with the game's recommended settings and default
CPU scheduling. Compare 100%, 150%, 200% and 300% at native game speed.
Check p99 frame time, shader stutter, GPU memory, and audio at 4K 120 Hz VRR.
Test manual pause, Home and resume, restoring controller focus, save/reload
and switching to PCSX2. Confirm standalone RPCS3 retains normal focus behavior.
Avoid suspending during saves or shader compilation. This is an integration
build with upstream's CPU code generation, without a measured performance claim.
