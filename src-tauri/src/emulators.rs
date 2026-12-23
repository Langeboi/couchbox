//! Built-in emulator and system definitions.
//! Paths, arguments, folders and cores can be overridden in config.json.
//!
//! Argument templates support these placeholders:
//!   {rom}        full path to the game file
//!   {core}       full path to the RetroArch core DLL for the system
//!   {scale}      internal resolution multiplier picked for the game (1..8)
//!   {romdir}     folder containing the game file
//!   {autostate}  extra RetroArch settings file written by Couchbox

pub struct Emulator {
    pub id: &'static str,
    pub name: &'static str,
    pub exe: &'static [&'static str],
    pub args: &'static [&'static str],
    pub scale_args: &'static [&'static str],
    /// Loads the "resume" save state the emulator wrote when it was closed.
    /// Lets Quick Resume continue even after the PC was turned off.
    pub resume_args: &'static [&'static str],
    pub saves_on_close: bool,
    pub notes: Option<&'static str>,
}

const BASE: Emulator =
    Emulator { id: "", name: "", exe: &[], args: &[], scale_args: &[], resume_args: &[], saves_on_close: false, notes: None };

pub static EMULATORS: &[Emulator] = &[
    Emulator {
        id: "retroarch",
        name: "RetroArch",
        exe: &["RetroArch\\retroarch.exe", "RetroArch-Win64\\retroarch.exe"],
        args: &["-f", "--appendconfig", "{autostate}", "-L", "{core}", "{rom}"],
        saves_on_close: true,
        notes: Some("Internal resolution is a per-core option in RetroArch. Set it once from the Quick Menu."),
        ..BASE
    },
    Emulator {
        id: "dolphin",
        name: "Dolphin",
        exe: &["Dolphin-x64\\Dolphin.exe", "Dolphin Emulator\\Dolphin.exe"],
        // Batch mode, full screen, rendered in its own window, and no "are you sure?" on quit.
        args: &["-b", "-C", "Dolphin.Display.Fullscreen=True", "-C", "Dolphin.Display.RenderToMain=False", "-C", "Dolphin.Interface.ConfirmStop=False", "-e", "{rom}"],
        scale_args: &["-C", "GFX.Settings.InternalResolution={scale}"],
        ..BASE
    },
    Emulator {
        id: "pcsx2",
        name: "PCSX2",
        exe: &["PCSX2\\pcsx2-qt.exe", "PCSX2\\pcsx2.exe"],
        args: &["-batch", "-nogui", "-fullscreen", "--", "{rom}"],
        saves_on_close: true,
        notes: Some("Upscaling is set per game in PCSX2 (right click > Properties > Graphics)."),
        ..BASE
    },
    Emulator {
        id: "duckstation",
        name: "DuckStation",
        exe: &["DuckStation\\duckstation-qt-x64-ReleaseLTCG.exe", "DuckStation\\duckstation-qt.exe"],
        args: &["-batch", "-nogui", "-fullscreen", "--", "{rom}"],
        resume_args: &["-resume"],
        saves_on_close: true,
        ..BASE
    },
    Emulator {
        id: "rpcs3",
        name: "RPCS3",
        exe: &["RPCS3\\rpcs3.exe"],
        args: &["--no-gui", "--fullscreen", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "ppsspp",
        name: "PPSSPP",
        exe: &["PPSSPP\\PPSSPPWindows64.exe"],
        // Exit PPSSPP when the game is quit instead of showing its menu.
        args: &["--fullscreen", "--pause-menu-exit", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "cemu",
        name: "Cemu",
        exe: &["Cemu\\Cemu.exe"],
        args: &["-f", "-g", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "ryujinx",
        name: "Ryujinx",
        exe: &["Ryujinx\\Ryujinx.exe", "publish\\Ryujinx.exe"],
        args: &["--fullscreen", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "eden",
        name: "Eden",
        exe: &["Eden\\eden.exe"],
        args: &["-f", "-g", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "lichiibox",
        name: "Lichiibox",
        exe: &["Lichiibox\\Lichiibox.exe"],
        args: &["-f", "-g", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "citron",
        name: "Citron",
        exe: &["Citron\\citron.exe"],
        args: &["-f", "-g", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "azahar",
        name: "Azahar",
        exe: &["Azahar\\azahar.exe"],
        args: &["-f", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "melonds",
        name: "melonDS",
        exe: &["melonDS\\melonDS.exe"],
        args: &["-f", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "xemu",
        name: "xemu",
        exe: &["xemu\\xemu.exe"],
        args: &["-full-screen", "-dvd_path", "{rom}"],
        ..BASE
    },
    Emulator {
        id: "xenia",
        name: "Xenia Canary",
        exe: &["xenia_canary\\xenia_canary.exe", "Xenia\\xenia_canary.exe"],
        args: &["--fullscreen=true", "{rom}"],
        ..BASE
    },
];

/// Which emulator runs a system, which file extensions count as games, and
/// the IGDB platform used for lookups.
pub struct System {
    pub id: &'static str,
    pub name: &'static str,
    pub emulator: &'static str,
    pub core: &'static str,
    pub ext: &'static [&'static str],
    pub igdb: u32,
    pub color: &'static str,
}

#[rustfmt::skip]
pub static SYSTEMS: &[System] = &[
    System { id: "nes", name: "NES", emulator: "retroarch", core: "mesen_libretro.dll", ext: &["nes", "zip"], igdb: 18, color: "#b3322f" },
    System { id: "snes", name: "Super Nintendo", emulator: "retroarch", core: "snes9x_libretro.dll", ext: &["sfc", "smc", "zip"], igdb: 19, color: "#6b5fb5" },
    System { id: "n64", name: "Nintendo 64", emulator: "retroarch", core: "mupen64plus_next_libretro.dll", ext: &["z64", "n64", "v64", "zip"], igdb: 4, color: "#2f8a3b" },
    System { id: "gb", name: "Game Boy", emulator: "retroarch", core: "gambatte_libretro.dll", ext: &["gb", "gbc", "zip"], igdb: 33, color: "#7d8a3a" },
    System { id: "gba", name: "Game Boy Advance", emulator: "retroarch", core: "mgba_libretro.dll", ext: &["gba", "zip"], igdb: 24, color: "#4a3f9a" },
    System { id: "nds", name: "Nintendo DS", emulator: "melonds", core: "", ext: &["nds"], igdb: 20, color: "#8a8f99" },
    System { id: "3ds", name: "Nintendo 3DS", emulator: "azahar", core: "", ext: &["3ds", "cci", "cxi", "3dsx"], igdb: 37, color: "#c0392b" },
    System { id: "gc", name: "GameCube", emulator: "dolphin", core: "", ext: &["iso", "gcm", "rvz", "gcz", "ciso"], igdb: 21, color: "#5b4aa8" },
    System { id: "wii", name: "Wii", emulator: "dolphin", core: "", ext: &["iso", "wbfs", "rvz", "wad"], igdb: 5, color: "#9aa3ad" },
    System { id: "wiiu", name: "Wii U", emulator: "cemu", core: "", ext: &["wud", "wux", "wua", "rpx"], igdb: 41, color: "#1f8fc9" },
    System { id: "switch", name: "Switch", emulator: "eden", core: "", ext: &["nsp", "xci"], igdb: 130, color: "#d63a3a" },
    System { id: "switch2", name: "Switch 2", emulator: "lichiibox", core: "", ext: &["nsp", "xci", "nup"], igdb: 508, color: "#e60012" },
    System { id: "genesis", name: "Mega Drive", emulator: "retroarch", core: "genesis_plus_gx_libretro.dll", ext: &["md", "gen", "bin", "zip"], igdb: 29, color: "#2b2b2b" },
    System { id: "saturn", name: "Saturn", emulator: "retroarch", core: "mednafen_saturn_libretro.dll", ext: &["cue", "chd"], igdb: 32, color: "#3c4a5c" },
    System { id: "dreamcast", name: "Dreamcast", emulator: "retroarch", core: "flycast_libretro.dll", ext: &["gdi", "cdi", "chd"], igdb: 23, color: "#e8792b" },
    System { id: "arcade", name: "Arcade", emulator: "retroarch", core: "fbneo_libretro.dll", ext: &["zip", "7z"], igdb: 52, color: "#c9a227" },
    System { id: "ps1", name: "PlayStation", emulator: "duckstation", core: "", ext: &["cue", "chd", "pbp", "m3u", "iso"], igdb: 7, color: "#7f8a99" },
    System { id: "ps2", name: "PlayStation 2", emulator: "pcsx2", core: "", ext: &["iso", "chd", "cso", "gz"], igdb: 8, color: "#2c3e8c" },
    System { id: "ps3", name: "PlayStation 3", emulator: "rpcs3", core: "", ext: &["bin", "iso"], igdb: 9, color: "#1d1d1f" },
    System { id: "psp", name: "PSP", emulator: "ppsspp", core: "", ext: &["iso", "cso", "pbp", "chd"], igdb: 38, color: "#3a3f47" },
    System { id: "xbox", name: "Xbox", emulator: "xemu", core: "", ext: &["iso", "xiso"], igdb: 11, color: "#2e8b2e" },
    System { id: "x360", name: "Xbox 360", emulator: "xenia", core: "", ext: &["iso", "xex", "zar"], igdb: 12, color: "#5aa02c" },
];

pub fn emulator(id: &str) -> Option<&'static Emulator> {
    EMULATORS.iter().find(|e| e.id == id)
}

pub fn system(id: &str) -> Option<&'static System> {
    SYSTEMS.iter().find(|s| s.id == id)
}
