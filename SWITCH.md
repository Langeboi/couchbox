# Couchbox on a Ryzen 7 3700X and RTX 3080 10 GB

This is a private Windows 11 test build. The normal Couchbox installer stays small.
The optional bundle includes separate emulator processes. It contains no games,
firmware, account data or keys.

## Library contract

| Library under the ROM root | Accepted files | Executable | Default Windows data |
| --- | --- | --- | --- |
| switch | NSP, XCI | Eden/eden.exe | %APPDATA%/eden |
| switch2 | NSP, XCI, NUP | Lichiibox/Lichiibox.exe | %APPDATA%/lichii |

Put each edition in its own folder and rescan. A Switch 2 edition belongs in
switch2 even if there is also a Switch release. A file extension does not prove
which console a game targets. No content decryption or header inference occurs.
If the roots coincide, both are skipped. Nested roots use the more specific one.
Moving an existing game changes its path-based library ID. Back up profiles first.

Both rows launch with -f -g and a single path argument. The backend ignores stale
system and game emulator overrides. Check custom executable paths in Settings
when migrating. Existing explicit paths and the configured emulator root take
priority over bundled resources. Missing executables cause a setup error.
No automatic cross-generation retry is permitted. Lichiibox receives the
session flag to return on stop. Stock Eden may require closing its window.

## Build choices and evidence

- [benkidd/Eden 33bd5c7](https://git.eden-emu.dev/benkidd/eden/src/commit/33bd5c78d6f4d97e7c7d6167096e798b82da2c54)
  was an ancestor of upstream 8bc5628, 59 commits behind when compared.
  The selected revision has no unique changes relative to that upstream head.
  Later fixes include a Metroid buffer limit and dependency metadata work.
  Keep the requested revision pinned while testing. Compare a newer upstream
  revision separately before adoption. This fork has no release feed.
- [Lichiibox 12cb2fc](https://github.com/Langeboi/Lichiibox/tree/12cb2fc27646356d198108e6b374760133b2c2c9)
  builds on nx2 ce9a6ca. Its own NX2_GPU_THREAD_SPLIT.md identifies a host GPU
  submission thread bottleneck in one workload. That observation does not
  establish a bottleneck on the target machine. Leave affinity and SMT alone.
- Windows builds use clang-cl with znver2 and Ninja. Eden needs CMake 4.4+
  and clang-scan-deps for C++20 modules plus Qt Charts. Lichiibox uses ThinLTO.
  Host compiler tuning cannot guarantee an improvement in generated guest code.
  Compare Lichiibox against lichiibox-baseline and Eden with the two znver2
  flags removed, holding compiler and all other settings constant.
- Both src/common/settings.h files default to Vulkan, 1x resolution, disk
  shader caching and asynchronous GPU emulation. Async shaders default off in
  Eden and on in Lichiibox. Preserve those defaults for correctness checks.
  Eden's src/video_core/vulkan_common/vulkan_device.cpp reads heap budgets
  when available. Lichiibox checks driver pipeline caching in
  src/video_core/renderer_vulkan/vk_pipeline_cache.cpp. The special NVIDIA
  cache variables in src/lichii/main.cpp are Unix-only. Keep caches separate.
  Do not reserve the full nominal 10 GB or change global driver settings.

## Quick Resume

Couchbox's Windows process layer minimizes windows, waits 350 ms, then suspends
the process tree. Resume wakes the tree and restores focus. Closing wakes it
first and sends WM_CLOSE. The existing timeout can force termination after
12 seconds. Save in-game first. Neither emulator provides a persistent resume
snapshot through this interface. Reboot, process exit and GPU resets can lose
the session. Minimized applications may still retain VRAM.

The branch permits one live session per emulator to prevent two writers to one
NAND or profile junction. It excludes both from automatic slot eviction.
Use at least two slots to keep both resident. If memory is tight, save and
close a game. No changes are made to other emulators' save formats.
Both Qt frontends expose pause_when_in_background in src/*/main_window.cpp.
Test with it enabled before relying on process suspension, particularly during
shader builds. A later cooperative protocol should acknowledge pause, audio
quiescence and idle save I/O before freezing. Current process suspension has
no such acknowledgement.

## Private bundled installer

On the Windows build machine use Python 3.11+, authenticated GitHub CLI with
read access to both sets of Actions artifacts, and the normal Couchbox build
prerequisites. Run npm ci, then the following from the Couchbox root.

    python scripts/bundle-switch.py <full-reviewed-Couchbox-SHA-of-successful-Eden-workflow>

The tool checks successful push runs for the pinned commits and repositories,
verifies the GitHub SHA-256 artifact digests before extraction, and checks
required files. A digest verifies integrity against GitHub metadata, not
independent publisher identity. Artifacts expire after seven days. The tool
stages only application files, invokes the existing Tauri NSIS builder and
removes its temporary directory. Look under src-tauri/target/release/bundle/nsis.
Use only for local testing. Before distribution assemble corresponding source,
dependency licenses and notices, and sign and verify release assets.

On the TV PC install once under the Windows user account. No GitHub login is
needed there. Bundled auto-discovery is restricted to a Ryzen 7 3700X with AVX2.
For first run open each emulator to finish its own setup, then launch via
Couchbox. Never put a portable user folder in managed-zen2. Standalone installs
may use a sibling user folder, which the save manager already understands.
Keep the previous installer and back up data before replacing either build.
Close all sessions, including suspended games. Use private bundled installers
for updates and disable regular Couchbox auto-downloads during the test.
Separate emulator self-updates and automatic rollback are not implemented.

## Acceptance on the target PC

1. Confirm 3840 × 2160 at 120 Hz in Windows, VRR on the display and the RTX
   3080 selected in each emulator. Keep game speed at 100%. A TV's ceiling
   does not justify changing the speed of a 30 or 60 FPS game.
2. Run an identical 60-second route three times per configuration. Separate
   cold and warmed caches. Record median, p95 and p99 frame time, peak dedicated
   and shared GPU memory, CPU thread load, stutter and visible errors. Compare
   1x with 2x only after a stable baseline. 30/60 FPS budgets are 33.3/16.7 ms.
3. Save, suspend Eden, launch Lichiibox, suspend and return. Repeat in reverse
   and run ten cycles with both resident. Record time to first responsive
   input, audio, focus, controller ownership, VRAM and save integrity. Repeat
   with a display mode change. Verify a second title on the same system is blocked.
4. Test clean install, interrupted packaging, upgrade and rollback on a spare
   Windows profile. Verify saves, metadata and caches remain separate. A green
   CI job alone does not test the Vulkan driver, TV, or controller.
