//! JSON files in %APPDATA%\Couchbox. The layout is the one the Electron
//! versions used, so settings, play time and profiles carry over unchanged.
use crate::util::{log, read_text};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;

pub struct JsonFile<T> {
    file: PathBuf,
    pub data: T,
    dirty: bool,
}

impl<T: Serialize + DeserializeOwned> JsonFile<T> {
    /// Loads a file on top of its defaults. An unreadable file is set aside
    /// instead of being overwritten.
    pub fn open(file: PathBuf, defaults: Value) -> Self {
        let mut merged = defaults.clone();
        let mut data = None;
        if let Some(text) = read_text(&file) {
            if let Ok(Value::Object(saved)) = serde_json::from_str(&text) {
                let target = merged.as_object_mut().expect("defaults are an object");
                for (k, v) in saved {
                    target.insert(k, v);
                }
                data = serde_json::from_value(merged).ok();
            }
            if data.is_none() {
                log(format!("[store] {} is damaged, starting fresh", file.display()));
                let _ = fs::copy(&file, file.with_extension("damaged.json"));
            }
        }
        let data = data.unwrap_or_else(|| serde_json::from_value(defaults).expect("valid defaults"));
        Self { file, data, dirty: false }
    }

    /// Marks the file as changed. It is written within half a second.
    pub fn save(&mut self) {
        self.dirty = true;
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub fn flush(&mut self) {
        if !self.dirty {
            return;
        }
        match self.write() {
            Ok(()) => self.dirty = false,
            Err(e) => log(format!("[store] {}: {e}", self.file.display())),
        }
    }

    fn write(&self) -> std::io::Result<()> {
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut tmp = self.file.clone().into_os_string();
        tmp.push(".tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&self.data)?)?;
        fs::rename(&tmp, &self.file)
    }
}

pub fn default_config() -> Value {
    json!({
        // Where emulators are installed. Each emulator is auto-detected inside it.
        "emulatorRoot": "C:\\Emulators",
        // Where games live. One subfolder per system id (ps2, gc, snes, ...).
        "romRoot": "C:\\ROMs",
        // Standalone PC ports, each in a folder with a couchbox.json (see ports.rs).
        "portRoot": "C:\\Ports",
        // Optional overrides, keyed by emulator id: { path, args }
        "emulators": {},
        // Optional overrides, keyed by system id: { folder, emulator, core }
        "systems": {},
        "retroarchCores": "",
        "igdb": { "clientId": "", "clientSecret": "" },
        "startOnLogin": false,
        "quitComboMs": 1500,
        // Quick Resume: keep up to this many games suspended in memory.
        "quickResume": true,
        "quickResumeSlots": 3,
        // Profiles: keep each profile's saves apart (used once there are 2+ profiles or NAS sync is on).
        "separateSaves": true,
        "askProfileOnStart": true,
        // Optional overrides for where an emulator keeps saves, keyed by emulator id: [paths]
        "saveDirs": {},
        // Save sync with a NAS or any shared folder, e.g. \\nas\games\couchbox
        "nas": { "enabled": false, "path": "" },
        // Performance overlay. Style: off, bar, detailed or fps. "show" lists what the bar contains.
        "overlay": { "style": "off", "position": "topLeft", "size": "medium", "show": ["fps", "gpu", "cpu", "ram"] },
        // Per-game settings keyed by game id.
        "gameSettings": {},
    })
}

/// Settings stay loosely typed: hand-edited and future keys must survive a save.
#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(transparent)]
pub struct Config(pub Map<String, Value>);

impl Default for Config {
    fn default() -> Self {
        serde_json::from_value(default_config()).expect("valid defaults")
    }
}

impl Config {
    /// Fills in nested defaults that a shallow merge leaves out.
    pub fn complete(&mut self) {
        let defaults = default_config();
        for key in ["igdb", "nas", "overlay", "emulators", "systems", "saveDirs", "gameSettings"] {
            let mut value = defaults[key].clone();
            if let (Some(target), Some(Value::Object(saved))) = (value.as_object_mut(), self.0.get(key)) {
                for (k, v) in saved {
                    target.insert(k.clone(), v.clone());
                }
            }
            self.0.insert(key.into(), value);
        }
    }

    /// Follows object keys. Anything missing reads as null.
    pub fn at(&self, path: &[&str]) -> &Value {
        let Some((first, rest)) = path.split_first() else { return &Value::Null };
        rest.iter().fold(self.0.get(*first).unwrap_or(&Value::Null), |v, k| v.get(*k).unwrap_or(&Value::Null))
    }

    /// A non-empty string, or None.
    pub fn text(&self, path: &[&str]) -> Option<&str> {
        self.at(path).as_str().filter(|s| !s.is_empty())
    }

    /// On unless it was explicitly turned off.
    pub fn enabled(&self, key: &str) -> bool {
        self.at(&[key]) != &Value::Bool(false)
    }

    pub fn is_true(&self, path: &[&str]) -> bool {
        self.at(path) == &Value::Bool(true)
    }

    pub fn number(&self, key: &str, fallback: u64) -> u64 {
        self.at(&[key]).as_f64().filter(|n| *n > 0.0).map(|n| n as u64).unwrap_or(fallback)
    }

    pub fn rom_root(&self) -> &str {
        self.text(&["romRoot"]).unwrap_or("C:\\ROMs")
    }

    pub fn game(&self, id: &str) -> Value {
        self.at(&["gameSettings", id]).clone()
    }

    pub fn display_id(&self) -> Option<i64> {
        self.at(&["displayId"]).as_i64()
    }

    pub fn igdb(&self) -> Option<Igdb> {
        Some(Igdb {
            client_id: self.text(&["igdb", "clientId"])?.into(),
            client_secret: self.text(&["igdb", "clientSecret"])?.into(),
        })
    }

    pub fn nas_path(&self) -> Option<&str> {
        if self.is_true(&["nas", "enabled"]) { self.text(&["nas", "path"]) } else { None }
    }
}

#[derive(Clone, PartialEq)]
pub struct Igdb {
    pub client_id: String,
    pub client_secret: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_config_files_load_and_keep_unknown_settings() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("config.json");
        fs::write(&file, "\u{feff}{\"romRoot\":\"D:\\\\Games\",\"nas\":{\"path\":\"Z:\\\\cb\"},\"eaGames\":[1],\"displayId\":2528732444}").unwrap();
        let mut f = JsonFile::<Config>::open(file.clone(), default_config());
        f.data.complete();
        assert_eq!(f.data.rom_root(), "D:\\Games");
        assert_eq!(f.data.at(&["nas", "enabled"]), &Value::Bool(false));
        assert_eq!(f.data.at(&["nas", "path"]), "Z:\\cb");
        assert_eq!(f.data.display_id(), Some(2528732444));
        assert!(f.data.enabled("quickResume"));
        f.save();
        f.flush();
        let saved: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(saved["eaGames"], json!([1]));
    }

    #[test]
    fn a_damaged_file_is_kept_aside() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("config.json");
        fs::write(&file, "{ oops").unwrap();
        let f = JsonFile::<Config>::open(file, default_config());
        assert_eq!(f.data.rom_root(), "C:\\ROMs");
        assert_eq!(fs::read_to_string(dir.path().join("config.damaged.json")).unwrap(), "{ oops");
    }
}
