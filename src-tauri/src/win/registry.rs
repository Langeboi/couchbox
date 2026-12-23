//! Reads where the game stores are, and manages starting at sign-in.
use crate::stores::{EaGame, Locations};
use crate::util::log;
use regex::Regex;
use std::path::Path;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE};
use winreg::RegKey;

fn subkeys(path: &str) -> Vec<(String, RegKey)> {
    let Ok(root) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(path) else { return Vec::new() };
    root.enum_keys().flatten().filter_map(|name| root.open_subkey(&name).ok().map(|k| (name, k))).collect()
}

fn text(key: &RegKey, name: &str) -> Option<String> {
    key.get_value::<String, _>(name).ok().map(|v| v.trim_matches(['"', '\0']).to_string()).filter(|v| !v.is_empty())
}

pub fn stores() -> Locations {
    let mut found = Locations::default();
    if let Ok(steam) = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Valve\\Steam") {
        found.steam = text(&steam, "SteamPath").unwrap_or_default();
    }
    // Some EA app games still register under Origin Games.
    for root in ["SOFTWARE\\WOW6432Node\\Origin Games", "SOFTWARE\\Origin Games"] {
        for (id, key) in subkeys(root) {
            let Some(folder) = text(&key, "Install Dir") else { continue };
            let leaf = || Path::new(&folder).file_name().unwrap_or_default().to_string_lossy().into_owned();
            let name = text(&key, "DisplayName").unwrap_or_else(leaf);
            found.ea.push(EaGame { name, offer_id: text(&key, "OfferId").unwrap_or(id), folder });
        }
    }
    // Installed EA titles also appear in Windows' installed programs, with their folder.
    let studio = Regex::new(r"(?i)Electronic Arts|^EA\b|Respawn|BioWare|Criterion|Maxis|Codemasters").unwrap();
    for root in ["SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"] {
        for (_, key) in subkeys(root) {
            if text(&key, "Publisher").is_some_and(|p| studio.is_match(&p)) {
                found.ea_folders.extend(text(&key, "InstallLocation"));
            }
        }
    }
    for (name, key) in subkeys("SOFTWARE\\WOW6432Node\\Rockstar Games") {
        if !["launcher", "rockstar games social club", "social club"].contains(&name.to_lowercase().as_str()) {
            if let Some(folder) = text(&key, "InstallFolder") {
                found.rockstar.push((name, folder));
            }
        }
    }
    found
}

const RUN: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";

/// True for a sign-in entry that starts another copy of Couchbox, such as the
/// Electron version. Two copies would fight over the screen.
fn other_copy(command: &str, exe: &str) -> bool {
    let path = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or_default(),
        None => command.to_lowercase().find(".exe").map_or(command, |i| &command[..i + 4]),
    };
    let name = path.rsplit(['\\', '/']).next().unwrap_or_default();
    name.eq_ignore_ascii_case("Couchbox.exe") && !path.eq_ignore_ascii_case(exe)
}

/// Turns starting at Windows sign-in on or off for this user.
pub fn start_at_sign_in(on: bool) {
    let result = (|| -> std::io::Result<()> {
        let exe = std::env::current_exe()?.to_string_lossy().into_owned();
        let (run, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey_with_flags(RUN, KEY_READ | KEY_WRITE)?;
        let old: Vec<String> = run
            .enum_values()
            .flatten()
            .filter(|(name, _)| run.get_value::<String, _>(name).is_ok_and(|v| other_copy(&v, &exe)))
            .map(|(name, _)| name)
            .collect();
        for name in old {
            run.delete_value(name)?;
        }
        if on {
            run.set_value("Couchbox", &format!("\"{exe}\""))
        } else {
            match run.delete_value("Couchbox") {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                other => other,
            }
        }
    })();
    if let Err(e) = result {
        log(format!("[startup] {e}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_other_copies_of_couchbox_are_replaced() {
        let me = "C:\\Users\\l\\AppData\\Local\\Couchbox\\Couchbox.exe";
        assert!(other_copy("\"C:\\Users\\l\\AppData\\Local\\Programs\\Couchbox\\Couchbox.exe\"", me));
        assert!(other_copy("C:\\My Apps\\couchbox.exe --hidden", me));
        assert!(!other_copy(&format!("\"{me}\""), me));
        assert!(!other_copy("\"C:\\Program Files\\Steam\\steam.exe\" -silent", me));
    }

    #[test]
    fn reading_the_stores_never_fails() {
        stores();
    }
}
