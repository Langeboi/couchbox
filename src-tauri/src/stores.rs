//! Finds installed PC games from Steam, Epic Games, the EA app and Rockstar Games.
//! Ports without a store are found in ports.rs and listed next to these.
use crate::ports::{self, Port};
use crate::scanner::Game;
use crate::store::Config;
use crate::util::{dir_key, env_dir, join, names, normalize, read_text, Result};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::LazyLock;

pub struct Store {
    pub id: &'static str,
    pub name: &'static str,
    pub color: &'static str,
}

pub static STORES: [Store; 5] = [
    Store { id: "steam", name: "Steam", color: "#66c0f4" },
    Store { id: "epic", name: "Epic Games", color: "#b8b8ba" },
    Store { id: "ea", name: "EA app", color: "#ff684d" },
    Store { id: "rockstar", name: "Rockstar Games", color: "#fcaf17" },
    Store { id: ports::SYSTEM, name: "PC ports", color: "#3fb8a9" },
];

/// Rockstar has no launch protocol. Each title ships a small bootstrapper that
/// starts the Rockstar Games Launcher, which then starts the game. Only these
/// known files, inside a folder found by the scan, are ever opened.
const ROCKSTAR_BOOTSTRAPPERS: [&str; 6] =
    ["PlayGTAV.exe", "PlayRDR2.exe", "PlayRDR.exe", "PlayGTAIV.exe", "PlayMaxPayne3.exe", "LANoire.exe"];

fn matches(pattern: &'static LazyLock<Regex>, text: &str) -> bool {
    pattern.is_match(text)
}

/// Builds the address that hands a game to its store. Never runs a manifest's
/// command line and never opens an address supplied by the interface.
pub fn launch_url(game: &Game) -> Result<String> {
    static STEAM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\A[0-9]+\z").unwrap());
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\A[A-Za-z0-9_.-]+\z").unwrap());
    static OFFER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\A[A-Za-z0-9_.:-]+\z").unwrap());
    let id = game.app_id.as_deref().unwrap_or_default();
    match game.system.as_str() {
        "steam" if matches(&STEAM, id) => return Ok(format!("steam://rungameid/{id}")),
        "epic" if matches(&NAME, id) => return Ok(format!("com.epicgames.launcher://apps/{id}?action=launch&silent=true")),
        "ea" if matches(&OFFER, id) => return Ok(format!("origin2://game/launch?offerIds={}", id.replace(':', "%3A"))),
        "rockstar" if matches(&NAME, id) && Path::new(&game.file).is_absolute() => {
            if let Some(exe) = ROCKSTAR_BOOTSTRAPPERS.iter().map(|exe| join(&game.file, exe)).find(|f| Path::new(f).is_file()) {
                return Ok(exe);
            }
        }
        // Its own program, checked against its folder again right before it starts.
        ports::SYSTEM => return Port::of(game).map(|p| p.exe).ok_or("The game's folder has changed. Try rescanning.".into()),
        _ => {}
    }
    Err("Invalid launcher or game ID. Try rescanning.".into())
}

#[derive(Clone, Debug, Default)]
pub struct EaGame {
    pub name: String,
    pub folder: String,
    pub offer_id: String,
}

/// Where to look for games.
#[derive(Clone, Debug, Default)]
pub struct Locations {
    pub steam: String,
    pub epic: String,
    pub ea: Vec<EaGame>,
    pub ea_folders: Vec<String>,
    /// (name, folder)
    pub rockstar: Vec<(String, String)>,
}

pub fn locations(config: &Config) -> Locations {
    #[cfg(windows)]
    let mut found = crate::win::registry::stores();
    #[cfg(not(windows))]
    let mut found = Locations::default();
    if let Some(root) = config.text(&["steamRoot"]) {
        found.steam = root.into();
    }
    if found.steam.is_empty() {
        let programs = env_dir("ProgramFiles(x86)").unwrap_or_else(|| "C:\\Program Files (x86)".into());
        found.steam = join(&programs, "Steam");
    }
    found.steam = normalize(&found.steam, cfg!(windows));
    let data = env_dir("ProgramData").unwrap_or_else(|| "C:\\ProgramData".into());
    found.epic = ["Epic", "EpicGamesLauncher", "Data", "Manifests"].iter().fold(data, |p, s| join(&p, s));
    for g in config.at(&["eaGames"]).as_array().into_iter().flatten() {
        let text = |key: &str| g[key].as_str().unwrap_or_default().to_string();
        found.ea.push(EaGame { name: text("name"), folder: text("folder"), offer_id: text("offerId") });
    }
    // The EA app's default install folders.
    for root in ["ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(|v| env_dir(v)) {
        for dir in ["EA Games", "Origin Games"].map(|d| join(&root, d)) {
            found.ea_folders.extend(names(&dir).iter().map(|n| join(&dir, n)));
        }
    }
    found
}

/// EA's own game list is encrypted, but every EA app and Origin install keeps
/// __Installer\installerdata.xml, which names the game and its offer IDs.
fn ea_install(folder: &str) -> Option<EaGame> {
    static OFFER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<contentID>\s*([A-Za-z0-9_.:-]+)\s*</contentID>").unwrap());
    static ENGLISH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)<gameTitle[^>]*locale="en_US"[^>]*>([^<]+)<"#).unwrap());
    static TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<gameTitle[^>]*>([^<]+)<").unwrap());
    let xml = read_text(join(folder, "__Installer/installerdata.xml"))?;
    let offer_id = OFFER.captures(&xml)?[1].to_string();
    let title = ENGLISH.captures(&xml).or_else(|| TITLE.captures(&xml)).map(|c| c[1].to_string());
    let name = title.or_else(|| Some(Path::new(folder).file_name()?.to_string_lossy().into()))?;
    let name = name.replace("&amp;", "&").replace("&apos;", "'").replace(['™', '®'], "").trim().to_string();
    Some(EaGame { name, folder: folder.into(), offer_id })
}

/// Quoted scalar pairs only. Steam escapes backslashes in library paths.
fn pairs(text: &str) -> Vec<(String, String)> {
    static PAIR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""([^"\r\n]+)"\s*"((?:\\.|[^"\\])*)""#).unwrap());
    static ESCAPE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\\(["\\])"#).unwrap());
    PAIR.captures_iter(text).map(|c| (c[1].to_lowercase(), ESCAPE.replace_all(&c[2], "$1").into_owned())).collect()
}

struct Manifest {
    values: HashMap<String, String>,
    steamapps: String,
}

impl Manifest {
    fn get(&self, key: &str) -> &str {
        self.values.get(key).map(String::as_str).unwrap_or_default()
    }
    fn flags(&self) -> u32 {
        self.get("stateflags").parse().unwrap_or(0)
    }
}

/// Every app manifest in every Steam library.
fn manifests(root: &str) -> Vec<Manifest> {
    let mut libraries = vec![root.to_string()];
    for (key, value) in pairs(&read_text(join(root, "steamapps/libraryfolders.vdf")).unwrap_or_default()) {
        if (key == "path" || key.bytes().all(|b| b.is_ascii_digit())) && Path::new(&value).is_absolute() {
            libraries.push(normalize(&value, cfg!(windows)));
        }
    }
    let mut seen = HashSet::new();
    libraries.retain(|l| seen.insert(dir_key(l)));
    let mut out = Vec::new();
    for library in libraries {
        let steamapps = join(&library, "steamapps");
        for name in names(&steamapps) {
            let lower = name.to_lowercase();
            if !(lower.starts_with("appmanifest_") && lower.ends_with(".acf")) {
                continue;
            }
            let values: HashMap<_, _> = pairs(&read_text(join(&steamapps, &name)).unwrap_or_default()).into_iter().collect();
            let m = Manifest { values, steamapps: steamapps.clone() };
            let id = m.get("appid");
            // 228980 is Steam's shared redistributables.
            if m.get("name").is_empty() || id == "228980" || lower != format!("appmanifest_{id}.acf") {
                continue;
            }
            out.push(m);
        }
    }
    out
}

fn steam_art(root: &str, app: &str, stem: &str, ext: &str) -> Option<String> {
    let cache = join(root, "appcache/librarycache");
    let sub = join(&cache, app);
    [join(&sub, &format!("{stem}{ext}")), join(&cache, &format!("{app}_{stem}{ext}"))]
        .into_iter()
        .find(|f| Path::new(f).is_file())
        .or_else(|| {
            // Newer Steam clients store language variants under an asset folder.
            let folder = join(&sub, stem);
            let first = names(&folder).into_iter().find(|n| [".jpg", ".png", ".webp"].iter().any(|e| n.to_lowercase().ends_with(e)))?;
            Some(join(&folder, &first))
        })
}

fn steam_games(root: &str) -> Vec<Game> {
    let mut out: Vec<Game> = Vec::new();
    for m in manifests(root) {
        let (id, dir) = (m.get("appid"), m.get("installdir"));
        if m.flags() & 4 == 0 || dir.contains(['\\', '/', ':']) || dir.chars().all(|c| c == '.') {
            continue;
        }
        let file = join(&join(&m.steamapps, "common"), dir);
        if !Path::new(&file).is_dir() {
            continue;
        }
        out.retain(|g| g.app_id.as_deref() != Some(id));
        out.push(Game {
            system: "steam".into(),
            app_id: Some(id.into()),
            name: m.get("name").into(),
            file,
            local_art: steam_art(root, id, "library_600x900", ".jpg"),
            local_hero: steam_art(root, id, "library_hero", ".jpg"),
            local_logo: steam_art(root, id, "logo", ".png"),
            ..Default::default()
        });
    }
    out
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Transfer {
    pub id: String,
    /// The library game this belongs to. A first install isn't in the library yet.
    pub game: String,
    pub name: String,
    pub phase: &'static str,
    pub done: Option<u64>,
    pub total: Option<u64>,
    /// Cover, background and logo files from Steam's own cache.
    #[serde(skip)]
    pub art: [Option<String>; 3],
}

const INSTALLED: &str = "Installed";

fn transfer(root: &str, m: &Manifest) -> Option<Transfer> {
    let flags = m.flags();
    let phases = [
        (512, "Paused"), (131_072, "Verifying"), (262_144, "Installing"), (524_288, "Preallocating"),
        (1_048_576, "Downloading"), (2_097_152, "Staging"), (4_194_304, "Committing"), (256, "Updating"),
    ];
    let phase = phases.iter().find(|(bit, _)| flags & bit != 0)?.1;
    let number = |key: &str| m.get(key).parse::<u64>().ok();
    let progress = number("bytestodownload").zip(number("bytesdownloaded")).filter(|(total, done)| *total > 0 && done <= total);
    let app = m.get("appid");
    let id = format!("steam-{app}");
    Some(Transfer {
        game: id.clone(),
        id,
        name: m.get("name").into(),
        phase,
        total: progress.map(|p| p.0),
        done: progress.map(|p| p.1),
        art: [("library_600x900", ".jpg"), ("library_hero", ".jpg"), ("logo", ".png")].map(|(stem, ext)| steam_art(root, app, stem, ext)),
    })
}

/// Watches Steam downloads. Disappearing alone may mean a cancelled download or
/// an offline drive, so a game only counts as finished once a clean, fully
/// installed manifest is seen after a transfer.
#[derive(Default)]
pub struct SteamMonitor {
    pending: HashSet<String>,
    art: HashSet<String>,
}

impl SteamMonitor {
    /// Artwork of a current transfer, which the page may load.
    pub fn owns_art(&self, file: &str) -> bool {
        self.art.contains(file)
    }

    /// Returns (active transfers, names of downloads that just finished).
    pub fn poll(&mut self, root: &str) -> (Vec<Transfer>, Vec<String>) {
        let mut active: Vec<Transfer> = Vec::new();
        let mut finished = Vec::new();
        for m in manifests(root) {
            let row = transfer(root, &m).or_else(|| {
                let id = format!("steam-{}", m.get("appid"));
                (m.flags() == 4 && self.pending.contains(&id))
                    .then(|| Transfer { id, name: m.get("name").into(), phase: INSTALLED, ..Default::default() })
            });
            let Some(row) = row else { continue };
            if row.phase == INSTALLED {
                self.pending.remove(&row.id);
                finished.push(row.name);
            } else {
                self.pending.insert(row.id.clone());
                active.push(row);
            }
        }
        self.art = active.iter().flat_map(|t| t.art.iter().flatten().cloned()).collect();
        (active, finished)
    }
}

pub fn scan_stores(at: &Locations) -> Vec<Game> {
    let mut games = steam_games(&at.steam);
    let game = |system: &str, app_id: &str, name: &str, folder: &str| Game {
        system: system.into(),
        app_id: Some(app_id.into()),
        name: name.into(),
        file: folder.into(),
        ..Default::default()
    };
    for item in names(&at.epic).iter().filter(|n| n.to_lowercase().ends_with(".item")) {
        let Some(m) = read_text(join(&at.epic, item)).and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { continue };
        let text = |key: &str| m[key].as_str().unwrap_or_default();
        let is = |key: &str, value: bool| m[key] == value;
        if text("LaunchExecutable").is_empty()
            || is("bIsIncompleteInstall", true)
            || is("bIsDLC", true)
            || is("bIsApplication", false)
            || is("bIsExecutable", false)
        {
            continue;
        }
        games.push(game("epic", text("AppName"), text("DisplayName"), text("InstallLocation")));
    }
    let mut known: HashSet<String> = at.ea.iter().map(|g| dir_key(&g.folder)).collect();
    let mut ea = at.ea.clone();
    for folder in &at.ea_folders {
        if Path::new(folder).is_absolute() && !known.contains(&dir_key(folder)) {
            if let Some(g) = ea_install(folder) {
                known.insert(dir_key(folder));
                ea.push(g);
            }
        }
    }
    games.extend(ea.iter().map(|g| game("ea", &g.offer_id, &g.name, &g.folder)));
    // A Rockstar title bought on Steam or Epic also registers with Rockstar. Keep the store copy.
    static SYMBOLS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^A-Za-z0-9_.-]+").unwrap());
    let owned: HashSet<String> = games.iter().map(|g| dir_key(&g.file)).collect();
    for (name, folder) in &at.rockstar {
        if !owned.contains(&dir_key(folder)) {
            games.push(game("rockstar", SYMBOLS.replace_all(name, "-").trim_matches('-'), name, folder));
        }
    }
    let mut unique: Vec<Game> = Vec::new();
    for mut g in games {
        let folder = Path::new(&g.file);
        if g.name.trim().is_empty() || !folder.is_absolute() || !folder.is_dir() || launch_url(&g).is_err() {
            continue;
        }
        g.pc = true;
        g.id = format!("{}-{}", g.system, g.app_id.as_deref().unwrap_or_default().replace(':', "~"));
        match unique.iter_mut().find(|u| u.id == g.id) {
            Some(old) => *old = g,
            None => unique.push(g),
        }
    }
    unique
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;

    struct Fixture {
        root: tempfile::TempDir,
        at: Locations,
        second: PathBuf,
        folder: String,
    }

    fn text(p: PathBuf) -> String {
        p.to_str().unwrap().into()
    }

    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let r = root.path();
            let (steam, epic, second) = (r.join("Steam"), r.join("Manifests"), r.join("Extra SSD"));
            let folder = second.join("steamapps").join("common").join("Test Game");
            for d in [&steam.join("steamapps"), &folder, &epic] {
                fs::create_dir_all(d).unwrap();
            }
            let vdf = format!("\"libraryfolders\" {{ \"1\" {{ \"path\" {} }} }}", json!(second));
            fs::write(steam.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();
            let at = Locations { steam: text(steam), epic: text(epic), ..Default::default() };
            Self { folder: text(folder), at, second, root }
        }
        fn manifest(&self, id: u32, flags: u32, extra: &str) {
            self.manifest_in(&self.second, id, flags, extra);
        }
        fn manifest_in(&self, base: &Path, id: u32, flags: u32, extra: &str) {
            let body = format!("\"AppState\" {{ \"appid\" \"{id}\" \"name\" \"Test Game\" \"installdir\" \"Test Game\" \"StateFlags\" \"{flags}\" {extra} }}");
            fs::write(base.join("steamapps").join(format!("appmanifest_{id}.acf")), body).unwrap();
        }
    }

    #[test]
    fn steam_libraries_epic_records_and_ea_offers() {
        let mut f = Fixture::new();
        f.manifest(12, 4, "");
        f.manifest(13, 1048576, "");
        f.manifest_in(Path::new(&f.at.steam), 14, 4, ""); // missing install folder
        f.manifest(228980, 4, "");
        let item = |app: &str, partial: bool| json!({ "DisplayName": "Mystery", "AppName": app, "InstallLocation": f.folder, "LaunchExecutable": "launch.exe", "bIsIncompleteInstall": partial }).to_string();
        let write = |name: &str, data: &str| fs::write(Path::new(&f.at.epic).join(format!("{name}.item")), data).unwrap();
        write("a", &item("abc-123", false));
        write("b", &item("abc-123", false));
        write("partial", &item("xyz", true));
        write("broken", "!!");
        f.at.ea.push(EaGame { name: "Racing".into(), folder: f.folder.clone(), offer_id: "Origin.OFR:123".into() });
        let games = scan_stores(&f.at);
        let ids: Vec<_> = games.iter().map(|g| g.id.as_str()).collect();
        assert_eq!(ids, ["steam-12", "epic-abc-123", "ea-Origin.OFR~123"]);
        let urls: Vec<_> = games.iter().map(|g| launch_url(g).unwrap()).collect();
        assert_eq!(urls, ["steam://rungameid/12", "com.epicgames.launcher://apps/abc-123?action=launch&silent=true", "origin2://game/launch?offerIds=Origin.OFR%3A123"]);
    }

    #[test]
    fn rejects_arbitrary_addresses_and_injected_parameters() {
        for system in ["steam", "epic", "ea", "file", "rockstar", "port"] {
            for id in ["file:///x", "abc?x=1", "123&arg=2", "1\n2", "1\n", ""] {
                assert!(launch_url(&Game { system: system.into(), app_id: Some(id.into()), ..Default::default() }).is_err());
            }
        }
    }

    #[test]
    fn steam_progress_is_separate_from_playability() {
        let f = Fixture::new();
        let bytes = "\"BytesToDownload\" \"1000\" \"BytesDownloaded\" \"245\"";
        f.manifest(12, 1048576 + 256, bytes);
        f.manifest(13, 4, bytes);
        let mut monitor = SteamMonitor::default();
        let expected = Transfer { id: "steam-12".into(), game: "steam-12".into(), name: "Test Game".into(), phase: "Downloading", total: Some(1000), done: Some(245), ..Default::default() };
        assert_eq!(monitor.poll(&f.at.steam), (vec![expected], vec![]));
        f.manifest(12, 512 + 256, "");
        let (active, _) = monitor.poll(&f.at.steam);
        assert_eq!((active[0].phase, active[0].done), ("Paused", None));
    }

    #[test]
    fn a_first_install_brings_its_own_art() {
        let f = Fixture::new();
        let cache = Path::new(&f.at.steam).join("appcache").join("librarycache").join("12");
        fs::create_dir_all(&cache).unwrap();
        let cover = text(cache.join("library_600x900.jpg"));
        fs::write(&cover, "").unwrap();
        f.manifest(12, 1048576, "");
        let mut monitor = SteamMonitor::default();
        let (active, _) = monitor.poll(&f.at.steam);
        assert_eq!(active[0].art, [Some(cover.clone()), None, None]);
        assert!(monitor.owns_art(&cover) && !monitor.owns_art("/etc/passwd"));
        f.manifest(12, 4, "");
        monitor.poll(&f.at.steam);
        assert!(!monitor.owns_art(&cover), "only while it is downloading");
    }

    #[test]
    fn completion_requires_positive_evidence_even_after_reconnect() {
        let f = Fixture::new();
        let mut monitor = SteamMonitor::default();
        let mut finished = || monitor.poll(&f.at.steam).1;
        f.manifest(13, 1048576, "");
        assert!(finished().is_empty());
        fs::remove_file(f.second.join("steamapps").join("appmanifest_13.acf")).unwrap();
        assert!(finished().is_empty());
        f.manifest(13, 131072, "");
        assert!(finished().is_empty());
        f.manifest(13, 4, "");
        assert_eq!(finished(), ["Test Game"]);
        assert!(finished().is_empty());

        let cache = Path::new(&f.at.steam).join("appcache").join("librarycache");
        fs::create_dir_all(cache.join("13").join("logo")).unwrap();
        fs::write(cache.join("13").join("logo").join("en.png"), "").unwrap();
        fs::write(cache.join("13_library_hero.jpg"), "").unwrap();
        let games = scan_stores(&f.at);
        assert_eq!(games[0].local_logo, Some(text(cache.join("13").join("logo").join("en.png"))));
        assert_eq!(games[0].local_hero, Some(text(cache.join("13_library_hero.jpg"))));
    }

    #[test]
    fn ea_games_by_installer_data_and_rockstar_by_bootstrapper() {
        let mut f = Fixture::new();
        f.manifest(12, 4, "");
        let r = f.root.path().to_path_buf();
        let (found, known, empty) = (r.join("EA Games").join("Mass Effect"), r.join("EA Games").join("Known"), r.join("EA Games").join("Empty"));
        for d in [&found.join("__Installer"), &known.join("__Installer"), &empty] {
            fs::create_dir_all(d).unwrap();
        }
        fs::write(found.join("__Installer").join("installerdata.xml"), "<DiPManifest><gameTitles><gameTitle locale=\"en_US\">Mass Effect™ Legendary Edition</gameTitle></gameTitles><contentIDs><contentID>Origin.OFR.50.0004174</contentID><contentID>1018910</contentID></contentIDs></DiPManifest>").unwrap();
        fs::write(known.join("__Installer").join("installerdata.xml"), "<contentIDs><contentID>999</contentID></contentIDs>").unwrap();
        let (rdr, unknown) = (r.join("Rockstar").join("Red Dead Redemption 2"), r.join("Rockstar").join("Unknown Title"));
        for d in [&rdr, &unknown] {
            fs::create_dir_all(d).unwrap();
        }
        fs::write(rdr.join("PlayRDR2.exe"), "").unwrap();
        f.at.ea.push(EaGame { name: "Known".into(), folder: text(known.clone()), offer_id: "Origin.OFR:1".into() });
        f.at.ea_folders = vec![text(found), text(known), text(empty), "relative/path".into()];
        f.at.rockstar = vec![
            ("Red Dead Redemption 2".into(), text(rdr.clone())),
            ("Unknown Title".into(), text(unknown)),
            ("Grand Theft Auto V".into(), f.folder.clone()), // also owned on Steam
        ];
        let games = scan_stores(&f.at);
        let list: Vec<_> = games.iter().map(|g| (g.id.as_str(), g.name.as_str())).collect();
        assert_eq!(list, [
            ("steam-12", "Test Game"),
            ("ea-Origin.OFR~1", "Known"),
            ("ea-Origin.OFR.50.0004174", "Mass Effect Legendary Edition"),
            ("rockstar-Red-Dead-Redemption-2", "Red Dead Redemption 2"),
        ]);
        assert_eq!(launch_url(&games[3]).unwrap(), text(rdr.join("PlayRDR2.exe")));
    }

    #[test]
    fn rockstar_only_opens_a_known_bootstrapper_in_the_scanned_folder() {
        let f = Fixture::new();
        fs::write(Path::new(&f.folder).join("evil.exe"), "").unwrap();
        for (id, file) in [("GTA", f.folder.as_str()), ("GTA", "relative"), ("../x", f.folder.as_str())] {
            assert!(launch_url(&Game { system: "rockstar".into(), app_id: Some(id.into()), file: file.into(), ..Default::default() }).is_err());
        }
    }
}
