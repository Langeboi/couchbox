# Couchbox for the living-room PC

[Download the Windows test installer](https://github.com/Langeboi/couchbox/actions/runs/51326650427/artifacts/17659174659) while the artifact is available. Sign in to GitHub first. This build targets Windows 11 x64 with the Ryzen 7 3700X. The two Zen 2 executables are only auto-detected on that CPU with AVX2. Do not start them on an unsupported machine.

## First run

1. Save your progress and close all emulators, including suspended sessions. Back up profiles, saves and RPCS3's dev_hdd0 before changing installations. This test build uses the same Couchbox app name and user data as the standard installer.
2. Extract the ZIP and run Couchbox_0.7.0_x64-setup.exe. Open the installed Couchbox folder using the shortcut's **Open file location** command. The installer places each emulator in its own folder.
3. Open each executable once for its initial setup. Configure controllers and choose Vulkan on the RTX 3080. Supply your own legally obtained game files and required system files. None are included.
4. In Couchbox, check **Settings → Emulators**. An existing explicit path or a copy in the configured emulator root takes precedence. Set each path to the executable below to select the bundled build explicitly.
5. Put games in separate folders under the ROM root (normally C:\ROMs) and rescan.

| Platform | ROM folder | Executable under the installation folder | Setup |
| --- | --- | --- | --- |
| Switch | switch | managed-zen2/Eden/eden.exe | [Eden setup](SWITCH.md) |
| Switch 2 | switch2 | managed-zen2/Lichiibox/Lichiibox.exe | [Lichiibox setup](SWITCH.md) |
| PlayStation 2 | ps2 | managed/PCSX2/pcsx2-qt.exe | [BIOS, memory cards and resume](PCSX2.md) |
| PlayStation 3 | ps3 | managed/RPCS3/rpcs3.exe | [Firmware, controllers and scaling](integrations/rpcs3/README.md) |

The two Switch libraries use folder assignment. An NSP or XCI file does not identify its generation. Do not point both libraries at the same folder. There is no cross-generation fallback.

## TV checks

Start at 3840 × 2160 and 120 Hz in Windows. Verify VRR on the TV. Keep native game speed and start at default internal resolution. For RPCS3, test 150%, 200% and 300% in Game Detail, restarting the game after each change. Keep the highest setting that maintains speed without graphics errors.

Launch one game per system. Check audio, controller ownership, focus, saving and returning Home. With at least two Quick Resume slots, suspend a game, play one on another platform and return. Save before suspending and avoid suspension during writes. Only one live game per emulator is supported. Close a protected session to free a slot. Only PCSX2 has optional disk resume among these four. Do not expect RAM sessions to survive exit or reboot.

## Build verification and updates

The [Windows run](https://github.com/Langeboi/couchbox/actions/runs/51326650427) passed 75 Rust tests and compared 585 extracted emulator files against the packaging inputs. These checks do not test gameplay or a live Windows install. To verify the extracted installer, run this in PowerShell in its directory.

    Get-FileHash .\Couchbox_0.7.0_x64-setup.exe -Algorithm SHA256

Expected SHA-256

    860536364032b1ec59c6f71b9260f69927cd68cc80fcd1081eff4658c0f021a1

The standard Couchbox update feed is disabled for this build to keep a standard release from replacing it. Keep a copy of the installer before the seven-day GitHub artifact expires. This is a private validation build. The maintainer must renew expired CI inputs in scripts/bundle-all.py from reviewed builds and check corresponding source, licenses and signing before distribution.
