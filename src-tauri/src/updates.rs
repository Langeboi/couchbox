//! Updates from GitHub Releases. Downloads in the background and only installs
//! when asked to, while nothing is running.
//!
//! Each release carries latest.json: { "version", "file", "sha512" }.
use crate::util::{err, log, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub const REPO: &str = "https://github.com/Langeboi/couchbox";

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Status {
    pub phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<&'static str>,
}

#[derive(Deserialize)]
struct Latest {
    version: String,
    file: String,
    sha512: String,
}

pub type Open = Box<dyn Fn(&str) -> Result<(Box<dyn Read>, u64)> + Send + Sync>;

pub struct Updates {
    current: String,
    dir: PathBuf,
    /// Opens an address and returns its body and length. None when updates aren't available.
    open: Option<Open>,
    notify: Box<dyn Fn(&Status) + Send + Sync>,
    state: Mutex<(Status, Option<PathBuf>)>,
}

/// Turns "1.2.3" into numbers. Previews like "1.2.3-beta" are not accepted.
fn version(text: &str) -> Option<[u64; 3]> {
    let parts: Vec<u64> = text.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    parts.try_into().ok()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

impl Updates {
    pub fn new(current: String, dir: PathBuf, open: Option<Open>, notify: impl Fn(&Status) + Send + Sync + 'static) -> Self {
        let phase = if open.is_some() { "idle" } else { "unavailable" };
        Self { current, dir, open, notify: Box::new(notify), state: Mutex::new((Status { phase, ..Default::default() }, None)) }
    }

    pub fn status(&self) -> Status {
        self.state.lock().0.clone()
    }

    fn set(&self, status: Status) {
        self.state.lock().0 = status.clone();
        (self.notify)(&status);
    }

    /// Checks and downloads in the background. Returns the status right after the check.
    pub fn check(self: &Arc<Self>) -> Status {
        {
            let mut s = self.state.lock();
            if !["idle", "current", "failed"].contains(&s.0.phase) {
                return s.0.clone();
            }
            s.0 = Status { phase: "checking", ..Default::default() };
        }
        (self.notify)(&self.status());
        match self.find() {
            Ok(None) => self.set(Status { phase: "current", ..Default::default() }),
            Ok(Some(latest)) => {
                self.set(Status { phase: "downloading", version: Some(latest.version.clone()), percent: Some(0), ..Default::default() });
                let me = self.clone();
                std::thread::spawn(move || match me.download(&latest) {
                    Ok(file) => {
                        let status = Status { phase: "ready", version: Some(latest.version), ..Default::default() };
                        *me.state.lock() = (status.clone(), Some(file));
                        (me.notify)(&status);
                    }
                    Err(e) => me.fail(&e),
                });
            }
            Err(e) => self.fail(&e),
        }
        self.status()
    }

    fn fail(&self, e: &str) {
        log(format!("[updates] {e}"));
        let message = if e.contains("404") { "No compatible GitHub release found" } else { "Update failed · Check connection and retry" };
        self.set(Status { phase: "failed", message: Some(message), ..Default::default() });
    }

    fn find(&self) -> Result<Option<Latest>> {
        let open = self.open.as_ref().ok_or("updates are off")?;
        let mut text = String::new();
        open(&format!("{REPO}/releases/latest/download/latest.json"))?.0.take(100_000).read_to_string(&mut text).map_err(err)?;
        let latest: Latest = serde_json::from_str(&text).map_err(err)?;
        let found = version(&latest.version).ok_or("not a stable version")?;
        let safe = latest.file.ends_with(".exe") && latest.file.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b));
        if !safe || latest.sha512.len() != 128 {
            return Err("invalid release metadata".into());
        }
        Ok(Some(latest).filter(|_| version(&self.current).is_some_and(|v| found > v)))
    }

    fn download(&self, latest: &Latest) -> Result<PathBuf> {
        let open = self.open.as_ref().ok_or("updates are off")?;
        let (mut body, length) = open(&format!("{REPO}/releases/download/v{}/{}", latest.version, latest.file))?;
        let _ = std::fs::remove_dir_all(&self.dir);
        std::fs::create_dir_all(&self.dir).map_err(err)?;
        let file = self.dir.join(&latest.file);
        let mut out = std::fs::File::create(&file).map_err(err)?;
        let mut hash = Sha512::new();
        let mut buffer = vec![0; 128 * 1024];
        let (mut done, mut shown) = (0u64, 0);
        loop {
            let n = body.read(&mut buffer).map_err(err)?;
            if n == 0 {
                break;
            }
            hash.update(&buffer[..n]);
            out.write_all(&buffer[..n]).map_err(err)?;
            done += n as u64;
            let percent = (done * 100).checked_div(length).unwrap_or(0).min(100);
            if percent > shown {
                shown = percent;
                self.set(Status { phase: "downloading", version: Some(latest.version.clone()), percent: Some(percent), ..Default::default() });
            }
        }
        drop(out);
        if !hex(&hash.finalize()).eq_ignore_ascii_case(&latest.sha512) {
            let _ = std::fs::remove_file(&file);
            return Err("the download does not match its checksum".into());
        }
        Ok(file)
    }

    /// Starts the downloaded installer. The caller quits right after.
    pub fn install(&self, busy: bool, run: impl FnOnce(&Path) -> Result<()>) -> Result<bool> {
        let file = {
            let s = self.state.lock();
            match &s.1 {
                Some(f) if s.0.phase == "ready" => f.clone(),
                _ => return Ok(false),
            }
        };
        if busy {
            return Err("Finish games, downloads and save sync before restarting.".into());
        }
        let ready = self.status();
        self.set(Status { phase: "installing", ..Default::default() });
        run(&file).inspect_err(|_| self.set(ready))?;
        Ok(true)
    }
}

/// Reads from the internet, for `Updates::new`.
pub fn from_web() -> Open {
    let agent = crate::metadata::agent(std::time::Duration::from_secs(1800));
    Box::new(move |url| {
        let body = agent.get(url).call().map_err(err)?.into_body();
        let length = body.content_length().unwrap_or(0);
        Ok((Box::new(body.into_reader()) as Box<dyn Read>, length))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn updates(version: &'static str, body: &'static [u8], hash: Option<&str>) -> (Arc<Updates>, tempfile::TempDir, Arc<AtomicUsize>) {
        let dir = tempfile::tempdir().unwrap();
        let sha = hash.map(String::from).unwrap_or_else(|| hex(&Sha512::digest(body)));
        let checks = Arc::new(AtomicUsize::new(0));
        let count = checks.clone();
        let open: Open = Box::new(move |url| {
            if url.ends_with("/latest/download/latest.json") {
                count.fetch_add(1, Ordering::SeqCst);
                let text = serde_json::json!({ "version": version, "file": "Couchbox-Setup.exe", "sha512": sha }).to_string();
                return Ok((Box::new(std::io::Cursor::new(text.into_bytes())) as Box<dyn Read>, 0));
            }
            assert_eq!(url, format!("{REPO}/releases/download/v{version}/Couchbox-Setup.exe"));
            Ok((Box::new(body), body.len() as u64))
        });
        (Arc::new(Updates::new("0.7.0".into(), dir.path().join("updates"), Some(open), |_| {})), dir, checks)
    }

    fn settle(u: &Updates) -> Status {
        while ["checking", "downloading"].contains(&u.status().phase) {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        u.status()
    }

    #[test]
    fn downloads_once_and_waits_until_nothing_is_running() {
        let (u, _dir, checks) = updates("1.0.0", b"installer", None);
        u.check();
        u.check();
        assert_eq!(settle(&u), Status { phase: "ready", version: Some("1.0.0".into()), ..Default::default() });
        assert_eq!(checks.load(Ordering::SeqCst), 1);
        assert!(u.install(true, |_| panic!("busy")).unwrap_err().contains("Finish games"));
        assert_eq!(u.install(false, |f| { assert_eq!(std::fs::read(f).unwrap(), b"installer"); Ok(()) }), Ok(true));
        assert_eq!(u.status().phase, "installing");
    }

    #[test]
    fn a_failed_installer_start_can_be_retried() {
        let (u, _dir, _) = updates("1.0.0", b"installer", None);
        u.check();
        settle(&u);
        assert!(u.install(false, |_| Err("blocked".into())).is_err());
        assert_eq!(u.status().phase, "ready");
    }

    #[test]
    fn a_tampered_download_is_refused() {
        let (u, dir, _) = updates("1.0.0", b"installer", Some(&"0".repeat(128)));
        u.check();
        assert_eq!(settle(&u).phase, "failed");
        assert_eq!(u.install(false, |_| panic!("never")), Ok(false));
        assert!(!dir.path().join("updates/Couchbox-Setup.exe").exists());
    }

    #[test]
    fn same_older_and_preview_versions_are_not_installed() {
        assert_eq!(updates("0.7.0", b"", None).0.check().phase, "current");
        assert_eq!(updates("0.6.9", b"", None).0.check().phase, "current");
        assert_eq!(updates("0.8.0-beta", b"", None).0.check().phase, "failed");
    }

    #[test]
    fn missing_releases_and_portable_builds_explain_themselves() {
        let missing: Open = Box::new(|_| Err("http status: 404".into()));
        let u = Arc::new(Updates::new("0.7.0".into(), "x".into(), Some(missing), |_| {}));
        assert_eq!(u.check().message, Some("No compatible GitHub release found"));
        assert_eq!(Arc::new(Updates::new("0.7.0".into(), "x".into(), None, |_| {})).check().phase, "unavailable");
    }
}
