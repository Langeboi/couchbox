//! User profiles. Each profile has its own play time, favorites and (optionally) saves.
//!   profiles/profiles.json              list of profiles (synced to the NAS with everything else)
//!   active-profile.json                 who is playing on this PC
//!   profiles/<id>/profile.json          play time + favorites for that profile
//!   profiles/<id>/saves/<emulator>/...  that profile's saves (see saves.rs)
use crate::store::JsonFile;
use crate::util::{log, now_ms, read_text, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const COLORS: [&str; 8] = ["#4d8dff", "#e5484d", "#3dd68c", "#f2c94c", "#b07cff", "#ff8a3d", "#2ec8d6", "#ff6fb5"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlayTime {
    pub seconds: i64,
    pub last_played: Option<i64>,
    pub sessions: i64,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ProfileData {
    pub playtime: BTreeMap<String, PlayTime>,
    pub favorites: Vec<String>,
    #[serde(flatten)]
    other: Map<String, Value>,
}

#[derive(Serialize, Deserialize)]
struct Index {
    profiles: Vec<Profile>,
}

#[derive(Serialize, Deserialize)]
struct Local {
    active: Option<String>,
}

pub struct Profiles {
    dir: PathBuf,
    pub root: PathBuf,
    index: JsonFile<Index>,
    local: JsonFile<Local>,
    data: BTreeMap<String, JsonFile<ProfileData>>,
}

fn trimmed(name: &str) -> Option<String> {
    let name: String = name.trim().chars().take(24).collect();
    Some(name).filter(|n| !n.is_empty())
}

impl Profiles {
    pub fn open(dir: &Path) -> Self {
        let root = dir.join("profiles");
        let _ = fs::create_dir_all(&root);
        let mut p = Self {
            dir: dir.into(),
            index: Self::open_index(&root),
            local: JsonFile::open(dir.join("active-profile.json"), json!({ "active": null })),
            data: BTreeMap::new(),
            root,
        };
        if p.list().is_empty() {
            p.migrate();
        }
        p
    }

    fn open_index(root: &Path) -> JsonFile<Index> {
        JsonFile::open(root.join("profiles.json"), json!({ "profiles": [] }))
    }

    /// First run with profiles: move the old shared play time and favorites into "Player 1".
    fn migrate(&mut self) {
        let id = self.create("Player 1").id;
        self.local.data.active = Some(id.clone());
        self.local.save();
        let read = |name: &str| read_text(self.dir.join(name)).and_then(|t| serde_json::from_str::<Value>(&t).ok());
        let playtime = read("playtime.json").and_then(|v| serde_json::from_value(v).ok());
        let config = read("config.json").unwrap_or_default();
        let d = self.data(&id);
        d.data.playtime = playtime.unwrap_or_default();
        if let Some(games) = config["gameSettings"].as_object() {
            d.data.favorites = games.iter().filter(|(_, s)| s["favorite"] == true).map(|(id, _)| id.clone()).collect();
        }
        d.save();
        self.flush();
    }

    pub fn list(&self) -> &[Profile] {
        &self.index.data.profiles
    }

    pub fn active_id(&self) -> String {
        let active = self.local.data.active.as_ref();
        self.list().iter().find(|p| Some(&p.id) == active).or(self.list().first()).map(|p| p.id.clone()).unwrap_or_default()
    }

    pub fn dir_of(&self, id: &str) -> PathBuf {
        self.root.join(id)
    }

    pub fn data(&mut self, id: &str) -> &mut JsonFile<ProfileData> {
        let file = self.root.join(id).join("profile.json");
        self.data.entry(id.into()).or_insert_with(|| JsonFile::open(file, json!({ "playtime": {}, "favorites": [] })))
    }

    pub fn current(&mut self) -> &mut JsonFile<ProfileData> {
        let id = self.active_id();
        self.data(&id)
    }

    /// After a NAS pull: read everything again, except changes that aren't written yet.
    pub fn reload(&mut self) {
        if !self.index.is_dirty() {
            self.index = Self::open_index(&self.root);
        }
        self.data.retain(|_, d| d.is_dirty());
    }

    pub fn create(&mut self, name: &str) -> Profile {
        let list = self.list();
        let unused = COLORS.iter().find(|c| !list.iter().any(|p| p.color == **c));
        let mut bytes = [0u8; 5];
        getrandom::fill(&mut bytes).expect("system random numbers");
        let p = Profile {
            id: bytes.iter().map(|b| format!("{b:02x}")).collect(),
            name: trimmed(name).unwrap_or_else(|| "Player".into()),
            color: unused.unwrap_or(&COLORS[list.len() % COLORS.len()]).to_string(),
            created_at: now_ms(),
        };
        self.index.data.profiles.push(p.clone());
        self.index.save();
        let _ = fs::create_dir_all(self.dir_of(&p.id).join("saves"));
        p
    }

    pub fn update(&mut self, id: &str, patch: &Value) {
        let Some(p) = self.index.data.profiles.iter_mut().find(|p| p.id == id) else { return };
        if let Some(name) = patch["name"].as_str().and_then(trimmed) {
            p.name = name;
        }
        if let Some(color) = patch["color"].as_str() {
            p.color = color.into();
        }
        self.index.save();
    }

    /// Removes a profile from the list. Its folder is kept in profiles/_deleted so nothing is lost.
    pub fn remove(&mut self, id: &str) -> Result<()> {
        if self.list().len() <= 1 {
            return Err("You need at least one profile.".into());
        }
        if id == self.active_id() {
            return Err("Switch to another profile before removing this one.".into());
        }
        if !self.list().iter().any(|p| p.id == id) {
            return Err("Unknown profile".into());
        }
        self.index.data.profiles.retain(|p| p.id != id);
        self.index.save();
        if let Some(mut d) = self.data.remove(id) {
            d.flush();
        }
        let trash = self.root.join("_deleted");
        let _ = fs::create_dir_all(&trash);
        if let Err(e) = fs::rename(self.dir_of(id), trash.join(format!("{id}-{}", now_ms()))) {
            log(format!("[profiles] could not set {id} aside: {e}"));
        }
        Ok(())
    }

    pub fn set_active(&mut self, id: &str) -> Result<()> {
        if !self.list().iter().any(|p| p.id == id) {
            return Err("Unknown profile".into());
        }
        self.local.data.active = Some(id.into());
        self.local.save();
        Ok(())
    }

    pub fn flush(&mut self) {
        self.index.flush();
        self.local.flush();
        self.data.values_mut().for_each(JsonFile::flush);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn existing_profiles_and_play_time_load_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        fs::create_dir_all(d.join("profiles/ab12cd34ef")).unwrap();
        fs::write(d.join("profiles/profiles.json"), r##"{"profiles":[{"id":"0000000000","name":"Kids","color":"#fff","createdAt":1},{"id":"ab12cd34ef","name":"Lange","color":"#4d8dff","createdAt":1765116000000}]}"##).unwrap();
        fs::write(d.join("active-profile.json"), r#"{"active":"ab12cd34ef"}"#).unwrap();
        fs::write(d.join("profiles/ab12cd34ef/profile.json"), r#"{"playtime":{"g":{"seconds":90,"lastPlayed":1765116000000,"sessions":2},"h":{"seconds":0,"lastPlayed":null,"sessions":0}},"favorites":["g"],"later":1}"#).unwrap();
        let mut p = Profiles::open(d);
        assert_eq!(p.active_id(), "ab12cd34ef");
        assert_eq!(p.current().data.playtime["g"], PlayTime { seconds: 90, last_played: Some(1765116000000), sessions: 2 });
        p.current().data.favorites.push("h".into());
        p.current().save();
        p.flush();
        let saved: Value = serde_json::from_str(&fs::read_to_string(d.join("profiles/ab12cd34ef/profile.json")).unwrap()).unwrap();
        assert_eq!(saved["favorites"], json!(["g", "h"]));
        assert_eq!(saved["later"], 1);
    }

    #[test]
    fn data_from_before_profiles_becomes_player_one() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("playtime.json"), r#"{"g":{"seconds":5,"lastPlayed":7,"sessions":1}}"#).unwrap();
        fs::write(dir.path().join("config.json"), r#"{"gameSettings":{"g":{"favorite":true},"h":{"scale":2}}}"#).unwrap();
        let mut p = Profiles::open(dir.path());
        assert_eq!(p.list()[0].name, "Player 1");
        assert_eq!(p.current().data.favorites, ["g"]);
        assert_eq!(p.current().data.playtime["g"].seconds, 5);
    }

    #[test]
    fn removing_keeps_the_folder_and_protects_the_active_profile() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = Profiles::open(dir.path());
        let first = p.active_id();
        assert!(p.remove(&first).is_err());
        let guest = p.create("  Guest  ");
        assert_eq!(guest.name, "Guest");
        assert_ne!(guest.color, p.list()[0].color);
        assert!(p.remove(&first).is_err());
        assert!(p.remove("../..").is_err());
        fs::write(p.dir_of(&guest.id).join("saves/x"), "save").unwrap();
        p.remove(&guest.id).unwrap();
        let kept = fs::read_dir(p.root.join("_deleted")).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read_to_string(kept.join("saves/x")).unwrap(), "save");
    }
}
