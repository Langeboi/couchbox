//! Standalone PC ports: games that run from a folder of their own, without a store.
//!
//! A port describes itself in a couchbox.json next to its program:
//!   {
//!     "id": "my-port",                  play time and saves are stored under this id, so never change it
//!     "name": "My Port",
//!     "exe": "MyPort.exe",              the program to start, in this folder
//!     "programs": ["Level2.exe"],       optional: other programs in this folder the game switches to
//!     "saves": ["saves"],               optional: save folders, inside this folder
//!     "cover": "cover.jpg",             optional pictures in this folder: cover, hero (background) and logo
//!     "igdbPlatform": 11                optional: where IGDB lists the game (6, Windows, if left out)
//!   }
//! The file is read again whenever it is needed. It can only name things inside
//! its own folder, and it can't pass arguments.
use crate::scanner::Game;
use crate::util::{dir_key, join, names, read_text};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const SYSTEM: &str = "port";
const MANIFEST: &str = "couchbox.json";
/// Deep enough for a port built from source: <ports>/<project>/out/build/release.
const DEPTH: u32 = 4;

#[derive(Clone, Debug, PartialEq)]
pub struct Port {
    pub id: String,
    pub name: String,
    pub folder: String,
    pub exe: String,
    /// Every program of the game, the one to start first.
    pub programs: Vec<String>,
    /// (name in the profile, folder)
    pub saves: Vec<(String, PathBuf)>,
    pub igdb: u32,
    cover: Option<String>,
    hero: Option<String>,
    logo: Option<String>,
}

/// A name of one file or folder: no path, drive, stream or device tricks.
fn plain(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|']) && !name.chars().any(char::is_control) && !name.ends_with(['.', ' '])
}

fn is_program(name: &str) -> bool {
    plain(name) && name.to_lowercase().ends_with(".exe")
}

/// "hdd/E/saves" -> its parts, if it stays inside the folder.
fn inside(path: &str) -> Option<Vec<&str>> {
    let parts: Vec<&str> = path.split(['/', '\\']).collect();
    parts.iter().all(|p| plain(p)).then_some(parts)
}

impl Port {
    /// The port in this folder, if there is a complete one.
    pub fn read(folder: &str) -> Option<Self> {
        let m: Value = serde_json::from_str(&read_text(join(folder, MANIFEST))?).ok()?;
        let text = |key: &str| m[key].as_str().map(str::trim).filter(|t| !t.is_empty());
        let list = |key: &str| m[key].as_array().into_iter().flatten().map(Value::as_str);
        let (id, name, exe) = (text("id")?, text("name")?, text("exe")?);
        if id.len() > 64 || !id.starts_with(|c: char| c.is_ascii_alphanumeric()) || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
            return None;
        }
        if !Path::new(folder).is_absolute() || !is_program(exe) || !Path::new(&join(folder, exe)).is_file() {
            return None;
        }
        let mut programs = vec![exe.to_string()];
        for p in list("programs") {
            programs.push(p.filter(|p| is_program(p))?.into());
        }
        // One bad save folder rejects the port. Skipping it would quietly share those saves.
        let mut saves: Vec<(String, PathBuf)> = Vec::new();
        for s in list("saves") {
            let parts = inside(s?)?;
            let path = parts.iter().fold(PathBuf::from(folder), |p, part| p.join(part));
            let key = |p: &Path| dir_key(&p.to_string_lossy());
            let overlaps = |(name, other): &(String, PathBuf)| {
                name.eq_ignore_ascii_case(&parts.join("-")) || Path::new(&key(other)).starts_with(key(&path)) || Path::new(&key(&path)).starts_with(key(other))
            };
            if saves.iter().any(overlaps) {
                return None;
            }
            saves.push((parts.join("-"), path));
        }
        let picture = |key: &str| {
            let name = text(key).filter(|n| plain(n) && [".png", ".jpg", ".jpeg", ".webp"].iter().any(|e| n.to_lowercase().ends_with(e)))?;
            Some(join(folder, name)).filter(|f| Path::new(f).is_file())
        };
        Some(Self {
            id: id.into(),
            name: name.into(),
            folder: folder.into(),
            exe: join(folder, exe),
            programs,
            saves,
            igdb: m["igdbPlatform"].as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(6),
            cover: picture("cover"),
            hero: picture("hero"),
            logo: picture("logo"),
        })
    }

    /// The port behind a game in the library, as it is on disk now.
    pub fn of(game: &Game) -> Option<Self> {
        if game.system != SYSTEM {
            return None;
        }
        Self::read(&game.file).filter(|p| Some(&p.id) == game.app_id.as_ref())
    }

    /// Where its saves go inside a profile.
    pub fn save_key(&self) -> String {
        format!("{SYSTEM}-{}", self.id)
    }

    fn game(self) -> Game {
        Game {
            id: self.save_key(),
            system: SYSTEM.into(),
            pc: true,
            app_id: Some(self.id),
            name: self.name,
            file: self.folder,
            local_art: self.cover,
            local_hero: self.hero,
            local_logo: self.logo,
            ..Default::default()
        }
    }

    /// One of its programs is open, whoever started it.
    pub fn is_running(&self) -> bool {
        #[cfg(windows)]
        return crate::win::process::is_running_in(&self.folder, &self.programs);
        #[cfg(not(windows))]
        return false;
    }
}

fn walk(folder: &str, depth: u32, out: &mut Vec<Port>) {
    if let Some(port) = Port::read(folder) {
        // Two copies of a port share play time and saves, so only the first one counts.
        if !out.iter().any(|p| p.id == port.id) {
            out.push(port);
        }
        return;
    }
    if depth == 0 {
        return;
    }
    for name in names(folder).iter().filter(|n| !n.starts_with('.')) {
        let path = join(folder, name);
        if std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir()) {
            walk(&path, depth - 1, out);
        }
    }
}

/// Every port in the ports folder.
pub fn scan(root: &str) -> Vec<Game> {
    let mut found = Vec::new();
    if Path::new(root).is_absolute() {
        walk(&crate::util::normalize(root, cfg!(windows)), DEPTH, &mut found);
    }
    found.into_iter().map(Port::game).collect()
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::smart_launch::launch_plan;
    use serde_json::json;
    use std::fs;

    /// Everything or Nothing as its build leaves it: two programs and an emulated hard disk.
    pub fn install(folder: &Path) -> Value {
        fs::create_dir_all(folder).unwrap();
        for f in ["EoN.exe", "EoNDriving.exe", "cover.jpg"] {
            fs::write(folder.join(f), "").unwrap();
        }
        let m = json!({ "id": "eon", "name": "007: Everything or Nothing", "exe": "EoN.exe", "programs": ["EoNDriving.exe"],
            "saves": ["hdd/E/UDATA"], "cover": "cover.jpg", "hero": "missing.jpg", "igdbPlatform": 11 });
        fs::write(folder.join(MANIFEST), m.to_string()).unwrap();
        m
    }

    fn text(p: &Path) -> &str {
        p.to_str().unwrap()
    }

    #[test]
    fn a_port_built_from_source_is_found_and_started_from_its_own_folder() {
        let dir = tempfile::tempdir().unwrap();
        let build = PathBuf::from(join(text(dir.path()), "007eon-recomp/out/build/release"));
        install(&build);
        // The project's own copy of the manifest has no program beside it.
        fs::create_dir_all(dir.path().join("007eon-recomp/couchbox")).unwrap();
        fs::copy(build.join(MANIFEST), dir.path().join("007eon-recomp/couchbox").join(MANIFEST)).unwrap();
        install(&dir.path().join("older copy/release"));
        let games = scan(text(dir.path()));
        assert_eq!(games.len(), 1);
        let g = &games[0];
        assert_eq!((g.id.as_str(), g.name.as_str(), g.pc), ("port-eon", "007: Everything or Nothing", true));
        assert_eq!(g.local_art.as_deref(), Some(text(&build.join("cover.jpg"))));
        assert_eq!(g.local_hero, None);
        assert_eq!(launch_plan(g, &json!({})).unwrap().url, text(&build.join("EoN.exe")));
        assert_eq!(Port::of(g).unwrap().igdb, 11);
        assert_eq!(Port::of(g).unwrap().programs, ["EoN.exe", "EoNDriving.exe"]);

        fs::remove_file(build.join("EoN.exe")).unwrap();
        assert!(launch_plan(g, &json!({})).is_err(), "the program is gone");
        assert!(scan("relative/folder").is_empty() && scan("/nowhere").is_empty());
    }

    #[test]
    fn a_manifest_cannot_reach_outside_its_folder() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("port");
        let good = install(&folder);
        fs::write(dir.path().join("other.exe"), "").unwrap();
        fs::write(folder.join("run.bat"), "").unwrap();
        let with = |key: &str, value: Value| {
            let mut m = good.clone();
            m[key] = value;
            fs::write(folder.join(MANIFEST), m.to_string()).unwrap();
            Port::read(text(&folder))
        };
        assert!(with("id", json!("eon")).is_some());
        for exe in [json!("../other.exe"), json!("..\\other.exe"), json!(text(&dir.path().join("other.exe"))), json!("run.bat"), json!("EoN.exe -x"), json!("gone.exe"), json!(""), json!(7)] {
            assert!(with("exe", exe.clone()).is_none(), "{exe}");
        }
        for saves in ["..", "../x", "hdd/../..", "/etc", "C:\\Users", "hdd//E", ".", ""] {
            assert!(with("saves", json!([saves])).is_none(), "{saves}");
        }
        for saves in [json!(["hdd", "hdd/E"]), json!(["hdd/E", "HDD"]), json!(["a/b", "a-b"]), json!([1])] {
            assert!(with("saves", saves.clone()).is_none(), "{saves}");
        }
        for id in ["", "../x", "a b", "Eon", "-x"] {
            assert!(with("id", json!(id)).is_none(), "{id}");
        }
        assert!(with("programs", json!(["../other.exe"])).is_none());
        assert_eq!(with("cover", json!("../secret.png")).unwrap().cover, None);
    }
}
