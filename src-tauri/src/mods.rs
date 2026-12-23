//! Only swap our own pack. Keep previous versions outside emulator search paths.
use crate::{
    saves::{app_data, pcsx2_root},
    util::{err, Result},
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    time::Duration,
};

const PACK:&str="https://github.com/cemu-project/cemu_graphic_packs/releases/download/Github991/graphicPacks991.zip";
const DIGEST: &str = "c672f055263b4488112ca47618d1cf4d2105fd7f5f77035c5de6440286f53aca";

/// Use public dump metadata or a bracketed identifier. Never infer IDs from a game name.
pub fn detect(file: &Path, emu: &str) -> Option<String> {
    let stem = file.file_stem()?.to_str()?.to_ascii_uppercase();
    let pattern = match emu {
        "pcsx2" => r"\b[A-Z]{4}-[0-9]{5}\b",
        "cemu" => r"\b00050000[A-F0-9]{8}\b",
        "eden" | "lichiibox" => r"\b01[A-F0-9]{14}\b",
        _ => return None,
    };
    let re = regex::Regex::new(pattern).ok()?;
    if emu == "cemu"
        && file
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("rpx"))
    {
        let meta = file.parent()?.parent()?.join("meta/meta.xml");
        if let Ok(f) = fs::File::open(meta) {
            let mut xml = String::new();
            f.take(1024 * 1024).read_to_string(&mut xml).ok()?;
            let tag =
                regex::Regex::new(r"(?i)<title_id[^>]*>\s*([0-9a-f]{16})\s*</title_id>").ok()?;
            if let Some(c) = tag.captures(&xml) {
                return re
                    .find(&c[1].to_ascii_uppercase())
                    .map(|m| m.as_str().to_owned());
            }
        }
    }
    let mut ids = re.find_iter(&stem);
    let id = ids.next()?;
    ids.next().is_none().then(|| id.as_str().to_owned())
}

fn paths(emu: &str, exe: &Path, title: &str) -> Result<(PathBuf, PathBuf)> {
    let dir = exe.parent().ok_or("Missing emulator directory")?;
    let hex = title.len() == 16 && title.bytes().all(|c| c.is_ascii_hexdigit());
    let (base, target) = match emu {
        "cemu" if hex && title.starts_with("00050000") => {
            let base = if dir.join("portable").is_dir() {
                dir.join("portable")
            } else if dir.join("mlc01").exists() || dir.join("settings.xml").exists() {
                dir.to_owned()
            } else {
                app_data().join("Cemu")
            };
            (
                base,
                PathBuf::from("graphicPacks").join(format!("Couchbox-{title}")),
            )
        }
        "eden" | "lichiibox" if hex && title.starts_with("01") => {
            let base = if dir.join("user").is_dir() {
                dir.join("user")
            } else {
                app_data().join(if emu == "eden" { "eden" } else { "lichii" })
            };
            (base, PathBuf::from("load").join(title).join("Couchbox"))
        }
        "pcsx2"
            if regex::Regex::new(r"^[A-Z]{4}-[0-9]{5}$")
                .unwrap()
                .is_match(title) =>
        {
            (
                pcsx2_root(exe),
                PathBuf::from("textures")
                    .join(title)
                    .join("replacements")
                    .join("Couchbox"),
            )
        }
        _ => return Err("Check the game’s 16-digit title ID or PS2 serial (SLUS-12345)".into()),
    };
    Ok((base.join("CouchboxPacks").join(title), base.join(target)))
}

fn safe(name: &str) -> bool {
    name.len() < 220
        && name.split('/').all(|s| {
            let stem = s.split('.').next().unwrap_or("").to_ascii_uppercase();
            !s.is_empty()
                && !s.ends_with(['.', ' '])
                && !matches!(stem.as_str(), "CON" | "PRN" | "NUL" | "AUX")
                && !stem.starts_with("LPT")
                && !stem.starts_with("COM")
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_.- ()!+".contains(&c))
        })
}
fn unpack(bytes: &[u8], dest: &Path, emu: &str, title: &str, official: bool) -> Result<usize> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(err)?;
    if zip.len() > 5000 {
        return Err("Too many files".into());
    }
    let mut packs = Vec::new();
    if emu == "cemu" {
        for i in 0..zip.len() {
            let f = zip.by_index(i).map_err(err)?;
            if let Some(prefix) = f
                .name()
                .strip_suffix("rules.txt")
                .filter(|p| p.is_empty() || p.ends_with('/'))
                .map(str::to_string)
            {
                let mut rules = String::new();
                f.take(262144).read_to_string(&mut rules).map_err(err)?;
                if rules
                    .lines()
                    .filter_map(|s| s.split_once('='))
                    .any(|(key, v)| {
                        key.trim().eq_ignore_ascii_case("titleIds")
                            && v.split(',').any(|t| t.trim().eq_ignore_ascii_case(title))
                    })
                {
                    packs.push(prefix);
                }
            }
        }
        if packs.is_empty() {
            return Err("No Cemu rules match this title ID".into());
        }
    }
    let mut names = HashSet::new();
    let mut left = 512 * 1024 * 1024u64;
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(err)?;
        if f.is_dir() {
            continue;
        }
        let name = f.name().to_owned();
        if emu == "cemu" && !packs.iter().any(|p| name.starts_with(p)) {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let ext = lower.rsplit('.').next().unwrap_or("");
        let valid = match emu {
            "cemu" => {
                matches!(ext, "txt" | "glsl") || official && matches!(ext, "asm" | "md" | "bak")
            }
            "pcsx2" => matches!(ext, "png" | "dds"),
            _ => {
                name.starts_with("romfs/")
                    && matches!(
                        ext,
                        "png"
                            | "dds"
                            | "json"
                            | "txt"
                            | "bfres"
                            | "bntx"
                            | "sarc"
                            | "szs"
                            | "pack"
                            | "zs"
                            | "bin"
                    )
            }
        };
        if !valid || !safe(&name) || f.is_symlink() || !names.insert(lower) {
            return Err(format!("Unsupported or conflicting entry {name}"));
        }
        let path = dest.join(name);
        fs::create_dir_all(path.parent().unwrap()).map_err(err)?;
        let mut out = fs::File::create_new(path).map_err(err)?;
        let n = std::io::copy(&mut f.take(left + 1), &mut out).map_err(err)?;
        left = left.checked_sub(n).ok_or("Pack exceeds 512 MiB")?;
    }
    if names.is_empty() {
        return Err("Empty pack".into());
    }
    Ok(names.len())
}

fn replace(next: &Path, current: &Path, backup: &Path) -> Result<()> {
    if !next.is_dir() {
        return Err("No pack available".into());
    }
    let old = current.exists();
    if old {
        fs::rename(current, backup).map_err(err)?
    }
    if let Err(e) = fs::rename(next, current) {
        if old {
            fs::rename(backup, current).map_err(err)?
        }
        return Err(err(e));
    }
    Ok(())
}

pub fn manage(emu: &str, exe: &Path, id: &str, title: &str, action: &str) -> Result<Value> {
    if id.len() != 16 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid library ID".into());
    }
    let inbox = app_data().join("Couchbox/ModInbox").join(id);
    fs::create_dir_all(&inbox).map_err(err)?;
    if action == "inbox" {
        crate::app::open(&inbox.to_string_lossy())?;
        return Ok(json!("Place one ZIP in the opened folder"));
    }
    let (store, live) = paths(emu, exe, &title.to_ascii_uppercase())?;
    fs::create_dir_all(&store).map_err(err)?;
    fs::create_dir_all(live.parent().unwrap()).map_err(err)?;
    let disabled = store.join("disabled");
    let previous = store.join("previous");
    let backup = store.join(format!("history-{}", crate::util::now_ms()));
    if live.exists() && !live.join(".couchbox").is_file() {
        return Err("Existing unmanaged pack. No changes made.".into());
    }
    match action {
        "toggle" => {
            if live.exists() && !disabled.exists() {
                fs::rename(&live, &disabled).map_err(err)?;
                return Ok(json!("Disabled Couchbox pack"));
            }
            if live.exists() || !disabled.is_dir() {
                return Err("No disabled pack to restore".into());
            }
            fs::rename(disabled, live).map_err(err)?;
            Ok(json!("Restored Couchbox pack"))
        }
        "rollback" => {
            if disabled.exists() {
                return Err("Enable the current pack first".into());
            }
            replace(&previous, &live, &backup)?;
            Ok(json!("Restored previous pack"))
        }
        "download" | "install" => {
            if disabled.exists() {
                return Err("Enable the current pack first".into());
            }
            let official = action == "download";
            let bytes = if official {
                if emu != "cemu" {
                    return Err("No verified source for this system".into());
                }
                let bytes = crate::metadata::agent(Duration::from_secs(30))
                    .get(PACK)
                    .call()
                    .map_err(err)?
                    .body_mut()
                    .with_config()
                    .limit(8_000_000)
                    .read_to_vec()
                    .map_err(err)?;
                if format!("{:x}", Sha256::digest(&bytes)) != DIGEST {
                    return Err("Unexpected community archive".into());
                }
                bytes
            } else {
                let files: Vec<_> = fs::read_dir(inbox)
                    .map_err(err)?
                    .flatten()
                    .map(|f| f.path())
                    .filter(|p| {
                        p.extension()
                            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
                    })
                    .collect();
                let [path] = files.as_slice() else {
                    return Err("Place exactly one ZIP in the game inbox".into());
                };
                if fs::metadata(path).map_err(err)?.len() > 128 * 1024 * 1024 {
                    return Err("ZIP exceeds 128 MiB".into());
                }
                fs::read(path).map_err(err)?
            };
            let stage = store.join(format!("stage-{}", crate::util::now_ms()));
            fs::create_dir(&stage).map_err(err)?;
            let result = (|| {
                let count = unpack(&bytes, &stage, emu, title, official)?;
                fs::write(
                    stage.join(".couchbox"),
                    format!("{:x}", Sha256::digest(&bytes)),
                )
                .map_err(err)?;
                if previous.exists() {
                    fs::rename(&previous, backup).map_err(err)?
                }
                replace(&stage, &live, &previous)?;
                Ok(json!(format!(
                    "Installed {count} files. Enable packs or textures in the emulator."
                )))
            })();
            if result.is_err() {
                let _ = fs::remove_dir_all(stage);
            }
            result
        }
        _ => Err("Unknown pack operation".into()),
    }
}

#[test]
fn rejects_unsafe_entries() {
    for name in [
        "../bad", "/root", "C:/file", "x\\y", "a./foo", "CON.png", "a:b", "a//b",
    ] {
        assert!(!safe(name))
    }
    assert!(safe("romfs/Textures/a.png"));
}
#[test]
fn preserves_pack_on_missing_update() {
    let root = tempfile::tempdir().unwrap();
    let live = root.path().join("live");
    fs::create_dir(&live).unwrap();
    assert!(replace(
        &root.path().join("missing"),
        &live,
        &root.path().join("old")
    )
    .is_err());
    assert!(live.exists());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn archive(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(data.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }
    #[test]
    fn detect_only_unambiguous_metadata() {
        assert_eq!(
            detect(Path::new("Game [000500001234abcd].wua"), "cemu").as_deref(),
            Some("000500001234ABCD")
        );
        assert!(detect(
            Path::new("A [000500001234abcd] [000500001234abce].wua"),
            "cemu"
        )
        .is_none());
        assert!(detect(Path::new("Game.wua"), "cemu").is_none());
        let d = tempfile::tempdir().unwrap();
        fs::create_dir(d.path().join("meta")).unwrap();
        fs::write(
            d.path().join("meta/meta.xml"),
            "<title_id type='hexBinary'>000500001234abcd</title_id>",
        )
        .unwrap();
        assert_eq!(
            detect(&d.path().join("code/main.rpx"), "cemu").as_deref(),
            Some("000500001234ABCD")
        );
    }
    #[test]
    fn only_matching_cemu_titles_are_selected() {
        let bytes = archive(&[
            (
                "a/rules.txt",
                "titleIds = 0005000011111111, 0005000022222222",
            ),
            ("a/shader.txt", "test"),
            ("b/rules.txt", "titleIds = 0005000033333333"),
        ]);
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            unpack(&bytes, dir.path(), "cemu", "0005000022222222", false).unwrap(),
            2
        );
        assert!(!dir.path().join("b").exists());
        assert!(unpack(&bytes, dir.path(), "cemu", "0005000044444444", false).is_err());
    }
    #[test]
    fn archive_cannot_escape_or_overwrite() {
        for name in [
            "romfs/../out.bin",
            "romfs/evil.exe",
            "romfs/evil.dll",
            "romfs/a.PNG",
        ] {
            let bytes = archive(&[("romfs/A.png", "data"), (name, "bad")]);
            let dir = tempfile::tempdir().unwrap();
            assert!(unpack(&bytes, dir.path(), "eden", "", false).is_err());
            assert_eq!(fs::read(dir.path().join("romfs/A.png")).unwrap(), b"data");
        }
    }
}
