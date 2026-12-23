//! Walks the ROM folders and builds the game list.
use crate::emulators::{System, SYSTEMS};
use crate::store::Config;
use crate::util::{join, normalize};
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::HashSet;
use std::path::Path;
use std::sync::LazyLock;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Game {
    pub id: String,
    pub system: String,
    pub name: String,
    /// The game file, or the install folder of a PC game.
    pub file: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub pc: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    pub local_art: Option<String>,
    pub local_logo: Option<String>,
    pub local_hero: Option<String>,
    pub added_at: i64,
}

impl Game {
    pub fn owns_art(&self, file: &str) -> bool {
        [&self.local_art, &self.local_hero, &self.local_logo].into_iter().flatten().any(|f| f == file)
    }
}

/// Never change this: play time, favorites and settings are stored under these ids.
pub fn game_id(system: &str, file: &str) -> String {
    let hash = Sha1::digest(format!("{system}|{}", file.to_lowercase()));
    hash[..8].iter().map(|b| format!("{b:02x}")).collect()
}

/// "Super Mario Sunshine (USA) [!].rvz" -> "Super Mario Sunshine"
pub fn clean_name(name: &str) -> String {
    static EXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\.[^.]+$").unwrap());
    static TAGS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s*[\[(][^\])]*[\])]").unwrap());
    let name = EXT.replace(name, "");
    let name = TAGS.replace_all(&name, "").replace('_', " ");
    name.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn base(file: &str) -> &str {
    file.rsplit(std::path::is_separator).next().unwrap_or(file)
}

fn parent(file: &str) -> &str {
    &file[..file.len() - base(file).len()].trim_end_matches(std::path::is_separator)
}

/// The extension with its dot, as written. Dotfiles have none.
fn extension(file: &str) -> &str {
    let name = base(file);
    match name.rfind('.') {
        Some(i) if i > 0 => &name[i..],
        _ => "",
    }
}

fn walk(dir: &str, depth: u32, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = join(dir, &e.file_name().to_string_lossy());
        if e.file_type().is_ok_and(|t| t.is_dir()) {
            if depth > 0 {
                walk(&p, depth - 1, out);
            }
        } else {
            out.push(p);
        }
    }
}

fn local_art(file: &str, suffix: &str) -> Option<String> {
    let stem = &file[..file.len() - extension(file).len()];
    [".png", ".jpg", ".jpeg", ".webp"].iter().map(|ext| format!("{stem}{suffix}{ext}")).find(|f| Path::new(f).exists())
}

struct Found {
    file: String,
    name: String,
    art: Option<String>,
}

/// PS3 games are folders with PS3_GAME/USRDIR/EBOOT.BIN (disc) or USRDIR/EBOOT.BIN (PSN).
fn scan_ps3(dir: &str) -> Vec<Found> {
    let mut games = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else { return games };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let path = join(dir, &name);
        if !e.file_type().is_ok_and(|t| t.is_dir()) {
            if extension(&name).eq_ignore_ascii_case(".iso") {
                games.push(Found { file: path, name: clean_name(&name), art: None });
            }
            continue;
        }
        let eboot = ["PS3_GAME/USRDIR/EBOOT.BIN", "USRDIR/EBOOT.BIN"].iter().map(|f| join(&path, f)).find(|f| Path::new(f).exists());
        if let Some(file) = eboot {
            games.push(Found { file, name: clean_name(&name), art: local_art(&path, "") });
        }
    }
    games
}

fn scan_system(sys: &System, folder: &str) -> Vec<Found> {
    let folder = normalize(folder, cfg!(windows));
    if sys.id == "ps3" {
        return scan_ps3(&folder);
    }
    let mut files = Vec::new();
    walk(&folder, 2, &mut files);
    let lower: HashSet<String> = files.iter().map(|f| f.to_lowercase()).collect();
    let m3u_dirs: HashSet<String> =
        files.iter().filter(|f| extension(f).eq_ignore_ascii_case(".m3u")).map(|f| parent(f).to_lowercase()).collect();
    let mut games = Vec::new();
    for file in &files {
        let ext = extension(file).to_lowercase();
        if ext.is_empty() || !sys.ext.contains(&&ext[1..]) {
            continue;
        }
        // Multi-file discs: prefer the .m3u / .cue over individual tracks.
        if ext != ".m3u" && sys.ext.contains(&"m3u") && m3u_dirs.contains(&parent(file).to_lowercase()) {
            continue;
        }
        let stem = file[..file.len() - extension(file).len()].to_lowercase();
        if (ext == ".bin" || ext == ".iso") && (lower.contains(&format!("{stem}.cue")) || lower.contains(&format!("{stem}.gdi"))) {
            continue;
        }
        // Wii U loadiine format: <Game>/code/<x>.rpx
        let name = if ext == ".rpx" { base(parent(parent(file))) } else { base(file) };
        games.push(Found { name: clean_name(name), art: local_art(file, ""), file: file.clone() });
    }
    games
}

pub fn system_folder(config: &Config, id: &str) -> String {
    config.text(&["systems", id, "folder"]).map(String::from).unwrap_or_else(|| join(config.rom_root(), id))
}

pub fn scan_library(config: &Config) -> Vec<Game> {
    let mut all = Vec::new();
    let roots = ["switch", "switch2"].map(|id| std::fs::canonicalize(system_folder(config, id)).ok());
    for sys in SYSTEMS {
        let other = match sys.id {
            "switch" => roots[1].as_deref(),
            "switch2" => roots[0].as_deref(),
            _ => None,
        };
        let folder = system_folder(config, sys.id);
        let own = std::fs::canonicalize(&folder).ok();
        for g in scan_system(sys, &folder) {
            // With nested roots the more specific library wins. Identical roots are ambiguous.
            if let (Some(other), Some(own)) = (other, own.as_deref()) {
                if other == own || (other.starts_with(own) &&
                    std::fs::canonicalize(&g.file).is_ok_and(|p| p.starts_with(other))) {
                    continue;
                }
            }
            all.push(Game {
                id: game_id(sys.id, &g.file),
                system: sys.id.into(),
                name: g.name,
                local_art: g.art,
                local_logo: local_art(&g.file, ".logo"),
                local_hero: local_art(&g.file, ".hero"),
                file: g.file,
                ..Default::default()
            });
        }
    }
    all.sort_by_cached_key(|g| g.name.to_lowercase());
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    pub fn config(root: &Path) -> Config {
        let mut c = Config::default();
        c.0.insert("romRoot".into(), json!(root.to_str().unwrap()));
        c
    }

    #[test]
    fn switch_generation_comes_from_the_library() {
        let root = tempfile::tempdir().unwrap();
        let mut c = config(root.path());
        for sub in ["switch", "switch2"] {
            fs::create_dir(root.path().join(sub)).unwrap();
            fs::write(root.path().join(sub).join("Test.XCI"), "").unwrap();
        }
        let games = scan_library(&c);
        assert_eq!(games.len(), 2);
        assert_ne!(games[0].system, games[1].system);
        assert_ne!(games[0].id, games[1].id);
        c.0.insert("systems".into(), json!({"switch2":{"folder":root.path().join("switch")}}));
        assert!(scan_library(&c).is_empty());
    }

    #[test]
    fn ids_are_the_ones_older_versions_stored() {
        // Values produced by the Electron version's gameId().
        assert_eq!(game_id("ps2", "C:\\ROMs\\ps2\\Night.iso"), "11e7bd6bffb5de27");
        assert_eq!(game_id("gc", "D:\\Spiele\\Größe Ähre (Europe).rvz"), "338795568f76febb");
    }

    #[test]
    fn names_lose_tags_and_extensions() {
        assert_eq!(clean_name("Super Mario Sunshine (USA) [!].rvz"), "Super Mario Sunshine");
        assert_eq!(clean_name("Some_Game  2 (Disc 1).cue"), "Some Game 2");
    }

    #[test]
    fn rom_sidecars_supply_independent_logos_and_widescreen_art() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("ps2");
        fs::create_dir(&dir).unwrap();
        for ext in ["iso", "logo.png", "hero.webp"] {
            fs::write(dir.join(format!("Night.{ext}")), "").unwrap();
        }
        let games = scan_library(&config(root.path()));
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].local_logo.as_deref(), dir.join("Night.logo.png").to_str());
        assert_eq!(games[0].local_hero.as_deref(), dir.join("Night.hero.webp").to_str());
        assert_eq!(games[0].local_art, None);
    }

    #[test]
    fn discs_show_once_and_folder_games_use_the_folder_name() {
        let root = tempfile::tempdir().unwrap();
        let add = |p: &str| {
            let f = root.path().join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, "").unwrap();
        };
        for f in [
            "ps1/Saga/Saga (Disc 1).cue", "ps1/Saga/Saga (Disc 1).bin", "ps1/Saga/Saga (Disc 2).cue", "ps1/Saga/Saga.m3u",
            "ps1/Solo.CUE", "ps1/Solo.iso", "ps1/a/b/c/too-deep.cue",
            "ps3/Ridge [BLES1]/PS3_GAME/USRDIR/EBOOT.BIN", "ps3/Arcade/USRDIR/EBOOT.BIN", "ps3/Disc.iso", "ps3/Junk/readme.txt",
            "wiiu/Tidal/code/main.rpx",
        ] {
            add(f);
        }
        let names: Vec<(String, String)> = scan_library(&config(root.path())).into_iter().map(|g| (g.system, g.name)).collect();
        let expected = [("ps3", "Arcade"), ("ps3", "Disc"), ("ps3", "Ridge"), ("ps1", "Saga"), ("ps1", "Solo"), ("wiiu", "Tidal")];
        assert_eq!(names, expected.map(|(a, b)| (a.to_string(), b.to_string())));
    }
}
