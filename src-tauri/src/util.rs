//! Small helpers shared by every module.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub type Result<T> = std::result::Result<T, String>;

pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn now_ms() -> i64 {
    millis(SystemTime::now()) as i64
}

pub fn millis(t: SystemTime) -> f64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

pub fn env_dir(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

/// Normalizes a path the way Node's `path.join` did. Game ids are hashes of
/// these strings, so play time and settings from older versions depend on it.
pub fn normalize(path: &str, windows: bool) -> String {
    let sep = if windows { '\\' } else { '/' };
    let p = if windows { path.replace('/', "\\") } else { path.to_string() };
    let bytes = p.as_bytes();
    let (prefix, rest) = if windows && p.starts_with("\\\\") {
        ("\\\\".to_string(), &p[2..])
    } else if windows && bytes.len() >= 3 && bytes[1] == b':' && bytes[2] == b'\\' {
        (p[..3].to_string(), &p[3..])
    } else if p.starts_with(sep) {
        (sep.to_string(), &p[1..])
    } else {
        (String::new(), p.as_str())
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in rest.split(sep) {
        match part {
            "" | "." => {}
            ".." if parts.last().is_some_and(|l| *l != "..") => {
                parts.pop();
            }
            ".." if !prefix.is_empty() => {}
            _ => parts.push(part),
        }
    }
    prefix + &parts.join(if windows { "\\" } else { "/" })
}

/// Joins and normalizes for the system Couchbox is running on.
pub fn join(base: &str, name: &str) -> String {
    normalize(&format!("{base}{}{name}", std::path::MAIN_SEPARATOR), cfg!(windows))
}

/// Compares folders regardless of case, separators and trailing slashes.
pub fn dir_key(dir: &str) -> String {
    normalize(dir, cfg!(windows)).to_lowercase()
}

pub fn read_text(file: impl AsRef<Path>) -> Option<String> {
    let bytes = std::fs::read(file).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    Some(text.strip_prefix('\u{feff}').unwrap_or(&text).to_string())
}

/// File names in a folder. A missing folder is simply empty.
pub fn names(dir: impl AsRef<Path>) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<String> = entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    out.sort();
    out
}

static LOG: OnceLock<PathBuf> = OnceLock::new();

/// Starts couchbox.log. The previous log is kept once it passes 1 MB.
pub fn open_log(dir: &Path) {
    let file = dir.join("couchbox.log");
    if std::fs::metadata(&file).is_ok_and(|m| m.len() > 1_000_000) {
        let _ = std::fs::rename(&file, dir.join("couchbox.old.log"));
    }
    let _ = LOG.set(file);
}

pub fn log(text: impl std::fmt::Display) {
    eprintln!("{text}");
    if let Some(file) = LOG.get() {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
            let _ = writeln!(f, "{} {text}", now_ms());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_match_what_node_produced() {
        for (input, expected) in [
            ("C:\\ROMs\\ps2\\Night.iso", "C:\\ROMs\\ps2\\Night.iso"),
            ("C:/ROMs//ps2\\Night.iso", "C:\\ROMs\\ps2\\Night.iso"),
            ("D:\\Games\\..\\ROMs\\.\\gc\\a.iso", "D:\\ROMs\\gc\\a.iso"),
            ("\\\\nas\\games\\\\ps1\\a.cue", "\\\\nas\\games\\ps1\\a.cue"),
        ] {
            assert_eq!(normalize(input, true), expected);
        }
        assert_eq!(normalize("/a//b/../c", false), "/a/c");
    }
}
