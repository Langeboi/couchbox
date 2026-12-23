//! Two-way save sync with a NAS (or any network / external folder).
//!
//! Mirrors the profiles folder (each profile's play time, favorites and saves)
//! to <NAS folder>/profiles. Rules, chosen to never lose a save:
//!  - A file that exists on one side only is copied to the other.
//!  - If both sides have it, the newer one wins (2 s tolerance for SMB clocks).
//!  - Before a file is overwritten, the old copy goes to .versions/<path>/<time>
//!    on that side; the last 5 versions of each file are kept.
//!  - Deletions are never propagated.
use crate::util::{log, millis, now_ms};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const SKIP: [&str; 4] = [".versions", "_deleted", "desktop.ini", "Thumbs.db"];
const KEEP_VERSIONS: usize = 5;
const TOLERANCE: Duration = Duration::from_secs(2);

type Files = BTreeMap<PathBuf, SystemTime>;

/// Lists files with their modified times. Fails if a folder that exists can't be
/// read, so a dropped connection never looks like "the other side has no saves".
fn walk(root: &Path, rel: &Path, out: &mut Files) -> io::Result<()> {
    let entries = match fs::read_dir(root.join(rel)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        other => other?,
    };
    for e in entries {
        let name = e?.file_name();
        let text = name.to_string_lossy();
        if SKIP.contains(&&*text) || text.ends_with(".tmp") {
            continue;
        }
        let path = rel.join(&name);
        let Ok(meta) = fs::metadata(root.join(&path)) else { continue };
        if meta.is_dir() {
            walk(root, &path, out)?;
        } else {
            out.insert(path, meta.modified()?);
        }
    }
    Ok(())
}

fn keep_version(root: &Path, rel: &Path) -> io::Result<()> {
    let src = root.join(rel);
    let dir = root.join(".versions").join(rel);
    fs::create_dir_all(&dir)?;
    let stamp = millis(fs::metadata(&src)?.modified()?).round() as i64;
    fs::copy(&src, dir.join(stamp.to_string()))?;
    let mut old: Vec<(i64, PathBuf)> = fs::read_dir(&dir)?
        .flatten()
        .filter_map(|e| Some((e.file_name().to_str()?.parse().ok()?, e.path())))
        .collect();
    old.sort_by_key(|(t, _)| -t);
    for (_, file) in old.into_iter().skip(KEEP_VERSIONS) {
        let _ = fs::remove_file(file);
    }
    Ok(())
}

fn copy(from: &Path, to: &Path, rel: &Path, modified: SystemTime) -> io::Result<()> {
    let dst = to.join(rel);
    if let Some(dir) = dst.parent() {
        fs::create_dir_all(dir)?;
    }
    if dst.exists() {
        keep_version(to, rel)?;
    }
    let mut tmp = dst.clone().into_os_string();
    tmp.push(".cbsync.tmp");
    fs::copy(from.join(rel), &tmp)?;
    fs::File::options().write(true).open(&tmp)?.set_modified(modified)?;
    fs::rename(&tmp, &dst)
}

/// Returns (pushed, pulled).
fn sync_dirs(local: &Path, remote: &Path) -> io::Result<(usize, usize)> {
    fs::create_dir_all(remote)?;
    let (mut l, mut r) = (Files::new(), Files::new());
    walk(local, Path::new(""), &mut l)?;
    walk(remote, Path::new(""), &mut r)?;
    let transfer = |from: &Path, to: &Path, source: &Files, target: &Files| -> io::Result<usize> {
        let mut count = 0;
        for (rel, time) in source {
            if target.get(rel).is_none_or(|t| time.duration_since(*t).is_ok_and(|d| d > TOLERANCE)) {
                copy(from, to, rel, *time)?;
                count += 1;
            }
        }
        Ok(count)
    };
    Ok((transfer(local, remote, &l, &r)?, transfer(remote, local, &r, &l)?))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NasStatus {
    pub state: &'static str,
    pub last_sync: Option<i64>,
    pub error: Option<String>,
    pub pushed: usize,
    pub pulled: usize,
}

pub struct NasSync {
    local: PathBuf,
    status: Mutex<NasStatus>,
    running: Mutex<()>,
}

impl NasSync {
    pub fn new(local: PathBuf) -> Self {
        let status = NasStatus { state: "off", last_sync: None, error: None, pushed: 0, pulled: 0 };
        Self { local, status: Mutex::new(status), running: Mutex::new(()) }
    }

    pub fn status(&self) -> NasStatus {
        self.status.lock().clone()
    }

    pub fn turned_off(&self) {
        self.status.lock().state = "off";
    }

    /// Syncs now and returns the new status. If a sync is already running, waits for that one.
    pub fn sync(&self, nas: &str) -> NasStatus {
        let Some(_running) = self.running.try_lock() else {
            drop(self.running.lock());
            return self.status();
        };
        {
            let mut s = self.status.lock();
            s.state = "syncing";
            s.error = None;
        }
        let result = match fs::metadata(nas) {
            Ok(_) => sync_dirs(&self.local, &Path::new(nas).join("profiles")).map_err(|e| e.to_string()),
            Err(_) => Err(format!("Can't reach {nas}")),
        };
        let mut s = self.status.lock();
        match result {
            Ok((pushed, pulled)) => *s = NasStatus { state: "ok", last_sync: Some(now_ms()), error: None, pushed, pulled },
            Err(e) => {
                log(format!("[nas] {e}"));
                s.state = "offline";
                s.error = Some(e);
            }
        }
        s.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, rel: &str, text: &str, age: u64) {
        let f = root.join(rel);
        fs::create_dir_all(f.parent().unwrap()).unwrap();
        fs::write(&f, text).unwrap();
        fs::File::options().write(true).open(&f).unwrap().set_modified(SystemTime::now() - Duration::from_secs(age)).unwrap();
    }

    #[test]
    fn newest_wins_old_versions_stay_and_nothing_is_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let (local, nas) = (dir.path().join("local"), dir.path().join("nas"));
        let remote = nas.join("profiles");
        write(&local, "p/saves/only-here", "a", 50);
        write(&remote, "p/saves/only-there", "b", 50);
        write(&local, "p/newer-here", "new", 10);
        write(&remote, "p/newer-here", "old", 90);
        write(&local, "p/newer-there", "old", 90);
        write(&remote, "p/newer-there", "new", 10);
        write(&local, "p/clock-skew", "mine", 10);
        write(&remote, "p/clock-skew", "theirs", 11);
        write(&local, "_deleted/x/save", "gone", 5);
        let sync = NasSync::new(local.clone());
        let s = sync.sync(nas.to_str().unwrap());
        assert_eq!((s.state, s.pushed, s.pulled), ("ok", 2, 2));
        let read = |p: PathBuf| fs::read_to_string(p).unwrap();
        for root in [&local, &remote] {
            assert_eq!(read(root.join("p/saves/only-here")), "a");
            assert_eq!(read(root.join("p/saves/only-there")), "b");
            assert_eq!(read(root.join("p/newer-here")), "new");
            assert_eq!(read(root.join("p/newer-there")), "new");
        }
        assert_eq!(read(local.join("p/clock-skew")), "mine");
        assert!(!remote.join("_deleted").exists());
        let version = fs::read_dir(remote.join(".versions/p/newer-here")).unwrap().next().unwrap().unwrap().path();
        assert_eq!(read(version), "old");
        let again = sync.sync(nas.to_str().unwrap());
        assert_eq!((again.pushed, again.pulled), (0, 0));
    }

    #[test]
    fn only_five_versions_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        for age in (1..=8).rev() {
            write(dir.path(), "save", &age.to_string(), age * 10);
            keep_version(dir.path(), Path::new("save")).unwrap();
        }
        assert_eq!(fs::read_dir(dir.path().join(".versions/save")).unwrap().count(), 5);
    }

    #[test]
    fn an_unreachable_nas_is_reported_and_touches_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let s = NasSync::new(dir.path().into()).sync("/nowhere/couchbox");
        assert_eq!(s.state, "offline");
        assert_eq!(s.error.as_deref(), Some("Can't reach /nowhere/couchbox"));
    }
}
