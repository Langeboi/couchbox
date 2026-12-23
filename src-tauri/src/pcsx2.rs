//! PCSX2 2.8 refuses a boot with -state -1 if the resume slot is missing.
//! Remember a single changed slot after a clean exit, never an arbitrary newest file.
use crate::saves;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn stamp(path: &Path) -> Option<String> {
    let m = path.metadata().ok()?;
    let time = m
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    (m.is_file() && m.len() > 0).then(|| format!("{}:{}", m.len(), time.as_nanos()))
}

fn slots(dir: &Path) -> BTreeMap<String, String> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            if !name.ends_with(".resume.p2s") || !entry.file_type().ok()?.is_file() {
                return None;
            }
            Some((name, stamp(&entry.path())?))
        })
        .collect()
}

pub struct Resume {
    marker: PathBuf,
    dir: PathBuf,
    before: BTreeMap<String, String>,
}

impl Resume {
    pub fn prepare(
        data: &Path,
        exe: &Path,
        rom: &Path,
        profile: &str,
        args: &mut Vec<String>,
        enabled: bool,
    ) -> Option<Self> {
        // Leave custom state, storage and boot arguments entirely under user control.
        if args != &["-batch", "-nogui", "-fullscreen", "--", rom.to_str()?] {
            return None;
        }
        let dir = saves::pcsx2_root(exe).join("sstates");
        let key = serde_json::to_vec(&(profile, rom, stamp(rom)?, exe, stamp(exe)?, &dir)).ok()?;
        let marker = data
            .join("pcsx2-resume")
            .join(format!("{:x}.json", Sha256::digest(key)));
        let before = slots(&dir);
        if enabled {
            if let Some((name, fingerprint)) = fs::read(&marker)
                .ok()
                .and_then(|b| serde_json::from_slice::<(String, String)>(&b).ok())
            {
                if before.get(&name) == Some(&fingerprint) {
                    // PCSX2 resolves its own disc serial and CRC, never load a guessed path.
                    args.splice(3..3, ["-state".into(), "-1".into()]);
                }
            }
        }
        Some(Self {
            marker,
            dir,
            before,
        })
    }

    pub fn started(&self) {
        // A crash or incompatible slot must not cause a permanent failed-boot loop.
        let _ = fs::remove_file(&self.marker);
    }

    pub fn clean_exit(self) {
        let mut changed = slots(&self.dir)
            .into_iter()
            .filter(|(k, v)| self.before.get(k) != Some(v));
        if let (Some(slot), None) = (changed.next(), changed.next()) {
            if let Ok(bytes) = serde_json::to_vec(&slot) {
                let _ = fs::create_dir_all(self.marker.parent().unwrap());
                let _ = fs::write(self.marker, bytes);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_matching_clean_exit_adds_a_resume_slot() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let exe = base.join("pcsx2-qt.exe");
        let rom = base.join("Two words.iso");
        fs::write(&exe, "app").unwrap();
        fs::write(&rom, "game").unwrap();
        fs::write(base.join("portable.txt"), "").unwrap();
        fs::create_dir(base.join("sstates")).unwrap();
        let slot = base.join("sstates/A (00000001).resume.p2s");
        let run = |who, enabled, expected| {
            let mut args = [
                "-batch",
                "-nogui",
                "-fullscreen",
                "--",
                rom.to_str().unwrap(),
            ]
            .map(String::from)
            .to_vec();
            let r = Resume::prepare(base, &exe, &rom, who, &mut args, enabled).unwrap();
            assert_eq!(args.iter().any(|a| a == "-state"), expected);
            if expected {
                assert_eq!(&args[3..6], ["-state", "-1", "--"]);
            }
            r
        };
        let r = run("one", true, false);
        r.started();
        fs::write(&slot, "state").unwrap();
        r.clean_exit();
        run("two", true, false);
        run("one", false, false);
        run("one", true, true).started();
        let r = run("one", true, false);
        fs::write(&slot, "new state").unwrap();
        fs::write(base.join("sstates/B.resume.p2s"), "another").unwrap();
        r.clean_exit();
        run("one", true, false);
    }
}
