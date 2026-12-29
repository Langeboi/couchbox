//! Per-profile saves.
//!
//! Each emulator keeps saves in its own folders (memory cards, save states, NAND
//! save data). When "separate saves per profile" is on, Couchbox moves those
//! folders into profiles/<id>/saves/<emulator>/<name> and leaves a directory
//! junction in the original place that points at the active profile. Switching
//! profile re-points the junctions, so every emulator sees that player's saves
//! without knowing about profiles. Junctions need no admin rights on Windows.
//!
//! RetroArch doesn't need junctions: its save folders are set per launch.
//!
//! Safety: the first time a folder is adopted, a copy is kept in
//! save-backups/<emulator>-<date>. Nothing is ever deleted; if an emulator
//! recreates a real folder where a junction should be, it is moved aside to
//! save-backups instead of being overwritten.
use crate::launcher::EmulatorStatus;
use crate::ports::Port;
use crate::store::Config;
use crate::util::{env_dir, log, now_ms, Result};
use serde_json::{json, Value};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const BACKUP_LIMIT: u64 = 2_000_000_000;

struct SaveDir {
    name: String,
    path: PathBuf,
}

fn exists(p: &Path) -> bool {
    fs::symlink_metadata(p).is_ok()
}

fn home() -> PathBuf {
    env_dir("USERPROFILE").or_else(|| env_dir("HOME")).unwrap_or_default().into()
}

fn docs() -> PathBuf {
    home().join("Documents")
}

pub fn app_data() -> PathBuf {
    env_dir("APPDATA").map(PathBuf::from).unwrap_or_else(|| home().join("AppData").join("Roaming"))
}

pub fn pcsx2_root(exe: &Path) -> PathBuf {
    let d = exe.parent().unwrap_or(Path::new(""));
    if exists(&d.join("portable.ini")) || exists(&d.join("portable.txt")) {
        let sub = fs::read_to_string(d.join("portable.txt")).unwrap_or_default();
        return d.join(sub.trim());
    }
    docs().join("PCSX2")
}

/// Where each emulator keeps its saves. Portable installs (a marker next to the exe) are checked first.
fn known_dirs(emulator: &str, exe: &Path) -> Vec<SaveDir> {
    let d = exe.parent().unwrap_or(Path::new("")).to_path_buf();
    let has = |marker: &str| exists(&d.join(marker));
    let either = |a: PathBuf, b: PathBuf| if exists(&a) { a } else { b };
    let user_or = |name: &str| if has("user") { d.join("user") } else { app_data().join(name) };
    let (base, subs): (PathBuf, &[(&str, &[&str])]) = match emulator {
        "dolphin" => (
            if has("portable.txt") { d.join("User") } else { either(app_data().join("Dolphin Emulator"), docs().join("Dolphin Emulator")) },
            &[("GC", &["GC"]), ("Wii", &["Wii"]), ("StateSaves", &["StateSaves"])],
        ),
        "pcsx2" => (
            pcsx2_root(exe),
            &[("memcards", &["memcards"]), ("sstates", &["sstates"])],
        ),
        "duckstation" => (
            if has("portable.txt") {
                d.clone()
            } else {
                let local = PathBuf::from(env_dir("LOCALAPPDATA").unwrap_or_default());
                either(local.join("DuckStation"), docs().join("DuckStation"))
            },
            &[("memcards", &["memcards"]), ("savestates", &["savestates"])],
        ),
        "ppsspp" => (
            if has("installed.txt") { docs().join("PPSSPP") } else { d.join("memstick") },
            &[("SAVEDATA", &["PSP", "SAVEDATA"]), ("PPSSPP_STATE", &["PSP", "PPSSPP_STATE"])],
        ),
        "rpcs3" => (d.clone(), &[("savedata", &["dev_hdd0", "home", "00000001", "savedata"])]),
        "cemu" => (
            if has("portable") { d.join("portable").join("mlc01") } else if has("mlc01") { d.join("mlc01") } else { app_data().join("Cemu").join("mlc01") },
            &[("save", &["usr", "save"])],
        ),
        "ryujinx" => (
            if has("portable") { d.join("portable") } else { app_data().join("Ryujinx") },
            &[("save", &["bis", "user", "save"])],
        ),
        "lichiibox" => (user_or("lichii"), &[("save", &["nand", "user", "save"])]),
        "eden" => (user_or("eden"), &[("save", &["nand", "user", "save"])]),
        "citron" => (user_or("citron"), &[("save", &["nand", "user", "save"])]),
        "azahar" => (user_or("Azahar"), &[("sdmc", &["sdmc"]), ("states", &["states"])]),
        "xenia" => (if has("portable.txt") { d.clone() } else { docs().join("Xenia") }, &[("content", &["content"])]),
        _ => return Vec::new(),
    };
    subs.iter().map(|(name, parts)| SaveDir { name: name.to_string(), path: parts.iter().fold(base.clone(), |p, s| p.join(s)) }).collect()
}

fn not_supported(emulator: &str) -> Option<&'static str> {
    match emulator {
        "melonds" => Some("melonDS keeps saves next to each game file."),
        "xemu" => Some("xemu keeps saves inside its hard disk image."),
        _ => None,
    }
}

/// True for symbolic links and Windows junctions.
fn is_link(p: &Path) -> bool {
    fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink())
}

fn create_link(target: &Path, link: &Path) -> io::Result<()> {
    #[cfg(windows)]
    return junction::create(target, link);
    #[cfg(not(windows))]
    return std::os::unix::fs::symlink(target, link);
}

/// Removes only the link, never what it points at.
fn remove_link(link: &Path) -> io::Result<()> {
    if !is_link(link) {
        return Err(io::Error::other("not a link"));
    }
    #[cfg(windows)]
    return fs::remove_dir(link);
    #[cfg(not(windows))]
    return fs::remove_file(link);
}

fn points_at(link: &Path, target: &Path) -> bool {
    let key = |p: &Path| {
        let text = p.to_string_lossy();
        let text = text.strip_prefix("\\\\?\\").or(text.strip_prefix("\\??\\")).unwrap_or(&text).to_string();
        let text = crate::util::normalize(&text, cfg!(windows));
        if cfg!(windows) { text.to_lowercase() } else { text }
    };
    fs::read_link(link).is_ok_and(|t| key(&t) == key(target))
}

/// Total size, giving up once it passes the limit.
fn dir_size(dir: &Path, limit: u64) -> u64 {
    let mut total = 0;
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let Ok(kind) = e.file_type() else { continue };
        if kind.is_dir() {
            total += dir_size(&e.path(), limit - total);
        } else if let Ok(m) = e.metadata() {
            total += m.len();
        }
        if total >= limit {
            return limit;
        }
    }
    total
}

/// Copies a folder tree with its modified times.
fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        let target = to.join(e.file_name());
        let kind = e.file_type()?;
        if kind.is_symlink() && fs::metadata(e.path()).is_ok_and(|m| m.is_dir()) {
            create_link(&fs::read_link(e.path())?, &target)?;
        } else if kind.is_dir() {
            copy_dir(&e.path(), &target)?;
        } else {
            fs::copy(e.path(), &target)?;
            // Emulators sort save states by date. A read-only file just keeps the new date.
            if let (Ok(time), Ok(f)) = (e.metadata()?.modified(), fs::File::options().write(true).open(&target)) {
                let _ = f.set_modified(time);
            }
        }
    }
    Ok(())
}

fn move_dir(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(dir) = to.parent() {
        fs::create_dir_all(dir)?;
    }
    match fs::rename(from, to) {
        Err(e) if e.kind() == io::ErrorKind::CrossesDevices => {
            copy_dir(from, to)?;
            fs::remove_dir_all(from)
        }
        other => other,
    }
}

/// "2026-12-23-08-53-00" in UTC, used in backup folder names.
fn stamp(ms: i64) -> String {
    let secs = ms / 1000;
    let (days, day) = (secs / 86400, secs % 86400);
    // Days to civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z % 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{:02}-{:02}-{:02}-{:02}", doy - (153 * mp + 2) / 5 + 1, day / 3600, day % 3600 / 60, day % 60)
}

pub struct SaveManager {
    profiles: PathBuf,
    backups: PathBuf,
}

impl SaveManager {
    pub fn new(data_dir: &Path) -> Self {
        Self { profiles: data_dir.join("profiles"), backups: data_dir.join("save-backups") }
    }

    fn store(&self, profile: &str, emulator: &str, name: &str) -> PathBuf {
        self.profiles.join(profile).join("saves").join(emulator).join(name)
    }

    fn dirs(&self, config: &Config, emulator: &str, exe: &str) -> Vec<SaveDir> {
        match config.at(&["saveDirs", emulator]).as_array().filter(|a| !a.is_empty()) {
            Some(custom) => custom
                .iter()
                .filter_map(|p| p.as_str())
                .map(|p| SaveDir { name: Path::new(p).file_name().unwrap_or_default().to_string_lossy().into(), path: p.into() })
                .filter(|d| !d.name.is_empty())
                .collect(),
            None => known_dirs(emulator, Path::new(exe)),
        }
    }

    /// RetroArch: extra config lines that put saves and states in the profile's folders.
    pub fn retroarch_lines(&self, profile: &str) -> Result<String> {
        let mut out = String::new();
        for (key, name) in [("savefile_directory", "saves"), ("savestate_directory", "states")] {
            let dir = self.store(profile, "retroarch", name);
            fs::create_dir_all(&dir).map_err(crate::util::err)?;
            out += &format!("{key} = \"{}\"\n", dir.to_string_lossy().replace('\\', "/"));
        }
        Ok(out)
    }

    /// Makes one emulator's save folders point at the given profile.
    /// Called before every launch and when switching profile.
    pub fn link(&self, config: &Config, emulator: &str, exe: &str, profile: &str) {
        for d in self.dirs(config, emulator, exe) {
            if let Err(e) = self.link_dir(emulator, &d, profile) {
                log(format!("[saves] {emulator} {}: {e}", d.path.display()));
            }
        }
    }

    /// The same for a PC port. Unlike an emulator it doesn't start if this fails:
    /// it would write into another profile's saves.
    pub fn link_port(&self, port: &Port, profile: &str) -> Result<()> {
        for (name, path) in &port.saves {
            let dir = SaveDir { name: name.clone(), path: path.clone() };
            self.link_dir(&port.save_key(), &dir, profile).map_err(|e| {
                // Some drives (exFAT) can't hold a junction. Leave the saves where the game looks for them.
                let store = self.store(profile, &port.save_key(), name);
                if !exists(path) && store.is_dir() {
                    let _ = copy_dir(&store, path);
                }
                log(format!("[saves] {} {}: {e}", port.id, path.display()));
                format!("Could not switch {} to this profile's saves ({e}).", port.name)
            })?;
        }
        Ok(())
    }

    fn link_dir(&self, emulator: &str, d: &SaveDir, profile: &str) -> io::Result<()> {
        let store = self.store(profile, emulator, &d.name);
        if is_link(&d.path) {
            if points_at(&d.path, &store) && store.is_dir() {
                return Ok(());
            }
            fs::create_dir_all(&store)?;
            remove_link(&d.path)?;
        } else if exists(&d.path) {
            // A real folder: adopt it. If this profile has nothing yet, these become its saves.
            let backup = self.backups.join(format!("{emulator}-{}-{}", d.name, stamp(now_ms())));
            if dir_size(&d.path, BACKUP_LIMIT) < BACKUP_LIMIT {
                copy_dir(&d.path, &backup)?;
            }
            let empty = !exists(&store) || fs::read_dir(&store)?.next().is_none();
            if empty {
                if exists(&store) {
                    fs::remove_dir(&store)?;
                }
                move_dir(&d.path, &store)?;
            } else {
                let mut aside = backup.into_os_string();
                aside.push("-unlinked");
                move_dir(&d.path, Path::new(&aside))?;
            }
        } else if let Some(dir) = d.path.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::create_dir_all(&store)?;
        create_link(&store, &d.path)
    }

    pub fn link_all(&self, config: &Config, emulators: &[EmulatorStatus], profile: &str) {
        for e in emulators {
            if let Some(exe) = &e.path {
                if !known_dirs(e.id, Path::new(exe)).is_empty() {
                    self.link(config, e.id, exe, profile);
                }
            }
        }
    }

    /// Turns per-profile saves off: replaces each junction with a real copy of the active profile's saves.
    pub fn unlink_all(&self, config: &Config, emulators: &[EmulatorStatus], profile: &str) {
        for e in emulators {
            let Some(exe) = &e.path else { continue };
            for d in self.dirs(config, e.id, exe) {
                self.unlink_dir(e.id, &d.name, &d.path, profile);
            }
        }
    }

    pub fn unlink_port(&self, port: &Port, profile: &str) {
        for (name, path) in &port.saves {
            self.unlink_dir(&port.save_key(), name, path, profile);
        }
    }

    fn unlink_dir(&self, key: &str, name: &str, path: &Path, profile: &str) {
        if !is_link(path) {
            return;
        }
        let store = self.store(profile, key, name);
        let restore = || -> io::Result<()> {
            remove_link(path)?;
            if exists(&store) { copy_dir(&store, path) } else { fs::create_dir_all(path) }
        };
        if let Err(e) = restore() {
            log(format!("[saves] unlink {}: {e}", path.display()));
        }
    }

    /// For Settings: where each installed emulator's saves are and whether they're per profile.
    pub fn status(&self, config: &Config, emulators: &[EmulatorStatus], ports: &[Port]) -> Value {
        let state = |path: &Path| if is_link(path) { "linked" } else if exists(path) { "shared" } else { "missing" };
        let mut out = Vec::new();
        for e in emulators {
            let Some(exe) = &e.path else { continue };
            out.push(if e.id == "retroarch" {
                json!({ "id": e.id, "name": e.name, "supported": true, "dirs": [{ "name": "saves + states", "path": "Set per launch", "state": "linked" }] })
            } else if let Some(note) = not_supported(e.id) {
                json!({ "id": e.id, "name": e.name, "supported": false, "note": note, "dirs": [] })
            } else {
                let dirs: Vec<Value> = self
                    .dirs(config, e.id, exe)
                    .iter()
                    .map(|d| json!({ "name": d.name, "path": d.path, "state": state(&d.path) }))
                    .collect();
                json!({ "id": e.id, "name": e.name, "supported": !dirs.is_empty(), "dirs": dirs })
            });
        }
        for p in ports {
            let dirs: Vec<Value> = p.saves.iter().map(|(name, path)| json!({ "name": name, "path": path, "state": state(path) })).collect();
            out.push(json!({ "id": p.save_key(), "name": p.name, "supported": !dirs.is_empty(), "dirs": dirs }));
        }
        Value::Array(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, SaveManager, Config, String, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let emu = dir.path().join("Emulators").join("PCSX2");
        fs::create_dir_all(emu.join("memcards")).unwrap();
        fs::write(emu.join("portable.ini"), "").unwrap();
        fs::write(emu.join("memcards").join("Mcd001.ps2"), "lange").unwrap();
        let saves = SaveManager::new(&dir.path().join("data"));
        let exe = emu.join("pcsx2-qt.exe").to_str().unwrap().to_string();
        (dir, saves, Config::default(), exe, emu.join("memcards"))
    }

    #[test]
    fn saves_follow_the_profile_and_come_back_when_turned_off() {
        let (dir, saves, config, exe, cards) = setup();
        let card = cards.join("Mcd001.ps2");
        saves.link(&config, "pcsx2", &exe, "one");
        assert!(is_link(&cards));
        assert_eq!(fs::read_to_string(&card).unwrap(), "lange");
        let backups = dir.path().join("data").join("save-backups");
        let backup = fs::read_dir(&backups).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read_to_string(backup.join("Mcd001.ps2")).unwrap(), "lange");

        saves.link(&config, "pcsx2", &exe, "two");
        assert!(!card.exists(), "the second profile starts fresh");
        fs::write(&card, "guest").unwrap();
        saves.link(&config, "pcsx2", &exe, "one");
        assert_eq!(fs::read_to_string(&card).unwrap(), "lange");
        saves.link(&config, "pcsx2", &exe, "one"); // no change

        let emulators = [EmulatorStatus::test("pcsx2", &exe)];
        assert_eq!(saves.status(&config, &emulators, &[])[0]["dirs"][0]["state"], "linked");
        saves.unlink_all(&config, &emulators, "one");
        assert!(!is_link(&cards));
        assert_eq!(fs::read_to_string(&card).unwrap(), "lange");
        assert_eq!(fs::read_to_string(saves.store("two", "pcsx2", "memcards").join("Mcd001.ps2")).unwrap(), "guest");
    }

    #[test]
    fn a_ports_saves_follow_the_profile_too() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("EoN");
        crate::ports::tests::install(&folder);
        let port = Port::read(folder.to_str().unwrap()).unwrap();
        let saves = SaveManager::new(&dir.path().join("data"));
        let udata = folder.join("hdd/E/UDATA");
        let state = || saves.status(&Config::default(), &[], &[port.clone()])[0]["dirs"][0]["state"].clone();

        // Linked before the game ever ran: its hard disk doesn't exist yet.
        assert_eq!(state(), "missing");
        saves.link_port(&port, "one").unwrap();
        assert_eq!(state(), "linked");
        fs::create_dir_all(udata.join("45410042")).unwrap();
        fs::write(udata.join("45410042/save"), "lange").unwrap();
        assert!(dir.path().join("data/profiles/one/saves/port-eon/hdd-E-UDATA/45410042/save").is_file(), "the NAS syncs this folder");
        saves.link_port(&port, "two").unwrap();
        assert!(fs::read_dir(&udata).unwrap().next().is_none(), "the second profile starts fresh");
        saves.link_port(&port, "one").unwrap();
        saves.unlink_port(&port, "one");
        assert_eq!(state(), "shared");
        assert_eq!(fs::read_to_string(udata.join("45410042/save")).unwrap(), "lange");

        // Something in the way is an error, not a silent mix-up.
        fs::remove_dir_all(folder.join("hdd")).unwrap();
        fs::write(folder.join("hdd"), "").unwrap();
        assert!(saves.link_port(&port, "one").is_err());
    }

    #[test]
    fn a_recreated_folder_is_moved_aside_not_overwritten() {
        let (dir, saves, config, exe, cards) = setup();
        saves.link(&config, "pcsx2", &exe, "one");
        remove_link(&cards).unwrap();
        fs::create_dir(&cards).unwrap();
        fs::write(cards.join("Mcd001.ps2"), "recreated").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(1100)); // a new timestamp
        saves.link(&config, "pcsx2", &exe, "one");
        assert_eq!(fs::read_to_string(cards.join("Mcd001.ps2")).unwrap(), "lange");
        let aside = fs::read_dir(dir.path().join("data").join("save-backups"))
            .unwrap()
            .flatten()
            .find(|e| e.file_name().to_string_lossy().ends_with("-unlinked"))
            .unwrap();
        assert_eq!(fs::read_to_string(aside.path().join("Mcd001.ps2")).unwrap(), "recreated");
    }

    #[test]
    fn retroarch_gets_folders_per_launch() {
        let (_dir, saves, ..) = setup();
        let lines = saves.retroarch_lines("one").unwrap();
        assert!(lines.starts_with("savefile_directory = \"") && lines.contains("/profiles/one/saves/retroarch/states\"\n"));
        assert!(!lines.contains('\\'));
    }

    #[test]
    fn stamps_are_dates() {
        assert_eq!(stamp(1_798_015_980_000), "2026-12-23-08-53-00");
        assert_eq!(stamp(1_709_164_800_000), "2024-02-29-00-00-00");
    }
}
