//! Resolves emulators, builds command lines, and runs games with Quick Resume.
//!
//! Quick Resume works on two levels:
//!  1. In memory (every emulator): "Home" freezes the emulator's process tree and
//!     minimizes it. Resuming unfreezes it and brings it back, instantly. Several
//!     games can be suspended at once, like a console.
//!  2. On disk (RetroArch, DuckStation): when a game is closed normally the emulator
//!     writes a resume state, and the next launch continues from it, even after a reboot.
use crate::displays::{self, Display};
use crate::emulators::{self, Emulator, EMULATORS};
use crate::scanner::Game;
use crate::store::Config;
use crate::util::{env_dir, err, join, now_ms, Result};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use sha1::{Digest, Sha1};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use parking_lot::{Condvar, Mutex};

#[cfg(windows)]
use crate::win::process;

#[cfg(not(windows))]
mod process {
    //! Enough to try the app and run its tests without Windows.
    use std::time::Duration;

    pub fn available_mb() -> Option<u64> { None }
    pub fn working_mb(_: u32) -> Option<u64> { None }
    fn signal(pid: u32, signal: i32) {
        unsafe { libc::kill(pid as i32, signal) };
    }
    pub fn suspend(pid: u32) {
        signal(pid, libc::SIGSTOP);
    }
    pub fn resume(pid: u32) {
        signal(pid, libc::SIGCONT);
    }
    pub fn close(pid: u32, _timeout: Duration) {
        signal(pid, libc::SIGCONT);
        signal(pid, libc::SIGTERM);
    }
    pub fn wait_game(_pid: u32, _timeout: Duration) {
        std::thread::sleep(Duration::from_millis(1500));
    }
    pub fn front(_pid: u32) {}
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmulatorStatus {
    pub id: &'static str,
    pub name: &'static str,
    pub path: Option<String>,
    pub notes: Option<&'static str>,
    pub supports_scale: bool,
    pub saves_on_close: bool,
}

impl EmulatorStatus {
    #[cfg(test)]
    pub fn test(id: &'static str, path: &str) -> Self {
        Self { id, name: id, path: Some(path.into()), notes: None, supports_scale: false, saves_on_close: false }
    }
}

// A shared file extension cannot tell us which generation a game targets.
fn fixed_emulator(system: &str) -> Option<&'static str> {
    match system {
        "switch" | "switch2" => emulators::system(system).map(|s| s.emulator),
        _ => None,
    }
}

fn protected(emulator: &str) -> bool {
    matches!(emulator, "eden" | "lichiibox" | "pcsx2" | "rpcs3" | "cemu")
}

fn selected_emulator<'a>(config: &'a Config, game: &Game, settings: &'a Value) -> &'a str {
    fixed_emulator(&game.system)
        .or_else(|| settings["emulator"].as_str().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| system_emulator(config, &game.system))
}

/// The emulator that runs a system, after overrides.
pub fn system_emulator<'a>(config: &'a Config, system: &str) -> &'a str {
    if let Some(id) = fixed_emulator(system) {
        return id;
    }
    let base = emulators::system(system).map(|s| s.emulator).unwrap_or_default();
    config.text(&["systems", system, "emulator"]).unwrap_or(base)
}

// The private bundle has only been targeted at this model. Other machines
// can still use a manually installed build compatible with their own CPU.
#[cfg(all(windows, target_arch = "x86_64"))]
fn bundled_root() -> Option<String> {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    static COMPATIBLE: LazyLock<bool> = LazyLock::new(|| {
        RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
            .and_then(|key| key.get_value::<String, _>("ProcessorNameString"))
            .is_ok_and(|brand| brand.contains("Ryzen 7 3700X"))
            && std::is_x86_feature_detected!("avx2")
    });
    if !*COMPATIBLE {
        return None;
    }
    Some(std::env::current_exe().ok()?.parent()?.join("managed-zen2").to_string_lossy().into_owned())
}

/// Returns the emulator's exe, or None if it isn't installed.
pub fn resolve_emulator(config: &Config, emulator: &Emulator) -> Option<String> {
    if let Some(path) = config.text(&["emulators", emulator.id, "path"]) {
        return Path::new(path).is_file().then(|| path.to_string());
    }
    let mut roots: Vec<String> = config.text(&["emulatorRoot"]).map(String::from).into_iter().collect();
    #[cfg(all(windows, target_arch = "x86_64"))]
    if matches!(emulator.id, "eden" | "lichiibox") {
        roots.extend(bundled_root());
    }
    if matches!(emulator.id, "pcsx2" | "rpcs3" | "cemu") {
        if let Ok(exe) = std::env::current_exe() {
            roots.push(exe.with_file_name("managed").to_string_lossy().into_owned());
        }
    }
    roots.push("C:\\".into());
    roots.extend(["ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(|v| env_dir(v)));
    roots.extend(env_dir("LOCALAPPDATA").map(|d| join(&d, "Programs")));
    let native = |rel: &str| if cfg!(windows) { rel.to_string() } else { rel.replace('\\', "/") };
    roots.iter().flat_map(|root| emulator.exe.iter().map(move |rel| join(root, &native(rel)))).find(|p| Path::new(p).is_file())
}

fn couchbox_rpcs3(path: &str) -> bool {
    Path::new(path).with_file_name("couchbox-api-v1.txt").is_file()
}

fn configure_rpcs3(process: &mut Command, settings: &Value) {
    process.env("COUCHBOX_RPCS3_SESSION", "1").env_remove("COUCHBOX_RPCS3_SCALE");
    if let Some(percent @ (100 | 150 | 200 | 250 | 300)) = settings["rpcs3Scale"].as_u64() {
        process.env("COUCHBOX_RPCS3_SCALE", percent.to_string());
    }
}

pub fn emulator_status(config: &Config) -> Vec<EmulatorStatus> {
    EMULATORS.iter().map(|e| {
        let path = resolve_emulator(config, e);
        let fork = e.id == "rpcs3" && path.as_deref().is_some_and(couchbox_rpcs3);
        EmulatorStatus {
            id: e.id,
            name: e.name,
            path,
            notes: e.notes,
            supports_scale: fork || !e.scale_args.is_empty(),
            saves_on_close: e.saves_on_close,
        }
    }).collect()
}

/// RetroArch reads these extra settings so it saves on close and reloads on launch.
fn retroarch_config(data_dir: &Path, load: bool, extra: &str) -> Result<String> {
    let tag = match extra {
        "" => "shared".into(),
        _ => Sha1::digest(extra)[..4].iter().map(|b| format!("{b:02x}")).collect::<String>(),
    };
    let file = data_dir.join(format!("retroarch-{}-{tag}.cfg", if load { "resume" } else { "save-only" }));
    let body = format!("savestate_auto_save = \"true\"\nsavestate_auto_load = \"{load}\"\n{extra}");
    if std::fs::read_to_string(&file).ok().as_deref() != Some(&body) {
        std::fs::write(&file, body).map_err(err)?;
    }
    Ok(file.to_string_lossy().into())
}

#[derive(Debug)]
pub struct GameCommand {
    pub exe: String,
    pub args: Vec<String>,
    pub emulator: &'static str,
}

/// `prepare` runs once the emulator is known, before it starts. It links the
/// profile's saves and returns extra RetroArch settings.
pub fn build_command(config: &Config, game: &Game, data_dir: &Path, prepare: impl FnOnce(&str, &str) -> Result<String>) -> Result<GameCommand> {
    static PLACEHOLDER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{(\w+)\}").unwrap());
    static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""[^"]*"|\S+"#).unwrap());

    let settings = config.game(&game.id);
    let id = selected_emulator(config, game, &settings);
    if matches!(id, "eden" | "lichiibox") && fixed_emulator(&game.system) != Some(id) {
        return Err(format!("Invalid emulator for {}.", game.system));
    }
    let def = emulators::emulator(id).ok_or_else(|| format!("Unknown emulator {id}."))?;
    let exe = resolve_emulator(config, def).ok_or_else(|| format!("{} is not installed. Set its path in Settings.", def.name))?;
    let dir = Path::new(&exe).parent().unwrap_or(Path::new("")).to_string_lossy().into_owned();
    let resume = settings["resumeFromSave"] != false && config.enabled("quickResume");

    let mut core = String::new();
    if def.id == "retroarch" {
        let base = emulators::system(&game.system).map(|s| s.core).unwrap_or_default();
        let name = config.text(&["systems", &game.system, "core"]).unwrap_or(base);
        let cores = config.text(&["retroarchCores"]).map(String::from).unwrap_or_else(|| join(&dir, "cores"));
        core = join(&cores, name);
        if name.is_empty() || !Path::new(&core).is_file() {
            return Err(format!("RetroArch core {name} is missing. Install it from RetroArch's Online Updater."));
        }
    }
    let extra_config = prepare(def.id, &exe)?;
    let autostate = if def.id == "retroarch" { retroarch_config(data_dir, resume, &extra_config)? } else { String::new() };
    let scale = settings["scale"].as_f64().unwrap_or(1.0);
    let rom_dir = Path::new(&game.file).parent().unwrap_or(Path::new("")).to_string_lossy().into_owned();
    let fill = |template: &str| {
        PLACEHOLDER
            .replace_all(template, |c: &regex::Captures| match &c[1] {
                "rom" => game.file.clone(),
                "core" => core.clone(),
                "romdir" => rom_dir.clone(),
                "scale" => scale.to_string(),
                "autostate" => autostate.clone(),
                _ => String::new(),
            })
            .into_owned()
    };

    let custom: Vec<&str> = config.at(&["emulators", def.id, "args"]).as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let template = if custom.is_empty() { def.args } else { &custom };
    let mut args: Vec<String> = Vec::new();
    for (i, a) in template.iter().enumerate() {
        let value = fill(a);
        if value.is_empty() && a.contains('{') {
            // Drop "--flag {placeholder}" pairs whose placeholder is empty.
            if i > 0 && template[i - 1].starts_with('-') {
                args.pop();
            }
            continue;
        }
        args.push(value);
    }
    let mut insert = |extra: &[&str]| {
        let at = args.iter().position(|a| *a == game.file || a == "-e" || a == "--").unwrap_or(0);
        args.splice(at..at, extra.iter().map(|a| fill(a)));
    };
    if scale > 1.0 {
        insert(def.scale_args);
    }
    if resume {
        insert(def.resume_args);
    }
    if let Some(extra) = settings["extraArgs"].as_str() {
        let words = WORD.find_iter(extra).map(|m| {
            let w = m.as_str();
            let w = w.strip_prefix('"').unwrap_or(w);
            w.strip_suffix('"').unwrap_or(w).to_string()
        });
        args.splice(0..0, words.collect::<Vec<_>>());
    }
    Ok(GameCommand { exe, args, emulator: def.id })
}

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Running,
    Suspended,
    Closing,
}

struct Session {
    token: u64,
    game: Game,
    profile: String,
    emulator: &'static str,
    pid: u32,
    state: State,
    started_at: i64,
    suspended_at: Option<i64>,
    played_ms: i64,
    active_since: Option<i64>,
    /// The output whose mode was changed for this game.
    device: Option<String>,
    settings: Value,
    /// The game was suspended before its first window was ready.
    interrupted: bool,
}

impl Session {
    fn stop_clock(&mut self) {
        if let Some(since) = self.active_since.take() {
            self.played_ms += now_ms() - since;
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub memory_mb: Option<u64>,
    pub game_id: String,
    pub state: State,
    pub started_at: i64,
    pub suspended_at: Option<i64>,
    pub played_ms: i64,
    pub emulator: &'static str,
}

/// A finished play session, from an emulator or a PC game.
pub struct Exit {
    pub game: Game,
    pub profile: String,
    pub played_ms: i64,
    pub error: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Starting,
    Resuming,
    Closing,
    /// The game is up. Couchbox steps aside.
    Ready,
    Done,
}

pub trait LauncherHost: Send + Sync {
    fn cover(&self, phase: Phase, game: &str);
    fn sessions_changed(&self);
    fn exited(&self, exit: Exit);
    fn prepare(&self, config: &Config, emulator: &str, exe: &str, profile: &str) -> Result<String>;
    fn output(&self) -> Option<Display>;
}

pub struct Launcher {
    host: Arc<dyn LauncherHost>,
    data_dir: PathBuf,
    sessions: Mutex<Vec<Session>>,
    ended: Condvar,
    /// Held while deciding to step aside, so a game suspended at that very
    /// moment can't leave the TV on an empty desktop.
    turn: Mutex<u64>,
}

impl Launcher {
    pub fn new(host: Arc<dyn LauncherHost>, data_dir: PathBuf) -> Arc<Self> {
        Arc::new(Self { host, data_dir, sessions: Mutex::default(), ended: Condvar::new(), turn: Mutex::new(0) })
    }

    pub fn list(&self) -> Vec<SessionInfo> {
        let info = |s: &Session| SessionInfo {
            memory_mb: process::working_mb(s.pid),
            game_id: s.game.id.clone(),
            state: s.state,
            started_at: s.started_at,
            suspended_at: s.suspended_at,
            played_ms: s.played_ms + s.active_since.map_or(0, |t| now_ms() - t),
            emulator: s.emulator,
        };
        self.sessions.lock().iter().map(info).collect()
    }

    pub fn pressure(&self) -> Value {
        serde_json::json!({"available": process::available_mb(), "sessions": self.list()})
    }

    /// The game being played right now.
    pub fn active(&self) -> Option<String> {
        self.sessions.lock().iter().find(|s| s.state == State::Running).map(|s| s.game.id.clone())
    }

    pub fn active_pid(&self) -> Option<u32> {
        self.sessions.lock().iter().find(|s| s.state == State::Running).map(|s| s.pid)
    }

    /// Runs `f` on a session that is in the expected state.
    fn with<R>(&self, game: &str, state: State, f: impl FnOnce(&mut Session) -> R) -> Option<R> {
        self.sessions.lock().iter_mut().find(|s| s.game.id == game && s.state == state).map(f)
    }

    fn apply_mode(&self, settings: &Value) -> Option<String> {
        let display = self.host.output()?;
        // No override: keep the desktop mode. Never switch resolution or refresh rate.
        let mode = displays::mode_for(settings, &display)?;
        displays::set_mode(&display.device, mode).then_some(display.device)
    }

    pub fn display_modes(&self) -> Vec<displays::Mode> {
        self.host.output().map(|d| displays::modes(&d.device)).unwrap_or_default()
    }

    /// Starts a game, or resumes it if it is suspended.
    pub fn launch(self: &Arc<Self>, config: &Config, game: &Game, profile: &str) -> Result<()> {
        let settings = config.game(&game.id);
        let existing = self.sessions.lock().iter_mut().find(|s| s.game.id == game.id).map(|s| {
            s.settings = settings.clone();
            s.state
        });
        if let Some(state) = existing {
            if state == State::Suspended {
                self.resume(&game.id);
            }
            return Ok(());
        }
        let chosen = selected_emulator(config, game, &settings);
        if protected(chosen) {
            // Profile junctions, writable NAND and memory cards belong to one process.
            if self.sessions.lock().iter().any(|s| s.emulator == chosen) {
                return Err("Close the current game for this system before starting another.".into());
            }
        }
        #[cfg(windows)]
        if protected(chosen) {
            if let Some(exe) = emulators::emulator(chosen).and_then(|e| resolve_emulator(config, e)) {
                if Path::new(&exe).file_name().and_then(|n| n.to_str()).is_some_and(process::is_running) {
                    return Err("Exit the open emulator before launching a game.".into());
                }
            }
        }
        let slots = config.number("quickResumeSlots", 3).max(1) as usize;
        let keep = |id: &str, emu: &str| protected(emu) || config.game(id)["pinned"] == true;
        if config.enabled("quickResume") {
            let reserve = config.number("reserveMb", 2048).min(16384);
            if !self.sessions.lock().is_empty() && process::available_mb().is_some_and(|mb| mb < reserve) {
                return Err("Low available RAM. Save and close a game or lower the Quick Resume reserve.".into());
            }
            let protected_count = self.sessions.lock().iter()
                .filter(|s| keep(&s.game.id, s.emulator)).count();
            if protected_count >= slots {
                return Err("Quick Resume is full. Save and close a protected game to free a slot.".into());
            }
        }
        // Only one game runs at a time: put the current one to sleep first.
        if let Some(active) = self.active() {
            if config.enabled("quickResume") { self.suspend(&active) } else { self.close(&active) }
        }
        // Keep a limited number of games in memory. The one suspended longest goes first.
        loop {
            let mut suspended: Vec<_> = self.list().into_iter().filter(|s| s.state == State::Suspended).collect();
            if suspended.len() < slots {
                break;
            }
            suspended.retain(|s| !keep(&s.game_id, s.emulator));
            let oldest = suspended.iter().min_by_key(|s| s.suspended_at)
                .ok_or("Save and close a protected game to free a slot.")?;
            self.close(&oldest.game_id);
        }

        let mut command = build_command(config, game, &self.data_dir, |emulator, exe| self.host.prepare(config, emulator, exe, profile))?;
        let ps2 = if command.emulator == "pcsx2" {
            crate::pcsx2::Resume::prepare(
                &self.data_dir, Path::new(&command.exe), Path::new(&game.file), profile,
                &mut command.args, config.enabled("quickResume") && settings["resumeFromSave"] != false,
            )
        } else {
            None
        };
        let device = self.apply_mode(&settings);
        let mut process = Command::new(&command.exe);
        if command.emulator == "lichiibox" {
            process.env("LICHIIBOX_SESSION", "1");
        } else if command.emulator == "rpcs3" && couchbox_rpcs3(&command.exe) {
            configure_rpcs3(&mut process, &settings);
        }
        process.args(&command.args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if let Some(dir) = Path::new(&command.exe).parent() {
            process.current_dir(dir);
        }
        let mut child = match process.spawn() {
            Ok(child) => child,
            Err(e) => {
                if let Some(d) = &device {
                    displays::reset_mode(d);
                }
                return Err(e.to_string());
            }
        };
        if let Some(r) = &ps2 {
            r.started();
        }
        let token = {
            let mut next = self.turn.lock();
            *next += 1;
            *next
        };
        let (now, pid) = (now_ms(), child.id());
        self.sessions.lock().push(Session {
            token,
            game: game.clone(),
            profile: profile.into(),
            emulator: command.emulator,
            pid,
            state: State::Running,
            started_at: now,
            suspended_at: None,
            played_ms: 0,
            active_since: Some(now),
            device,
            settings,
            interrupted: false,
        });
        self.host.sessions_changed();
        // Keep Couchbox's loading screen on top until the game is up and full screen,
        // so the emulator's own window and menus are never seen.
        self.host.cover(Phase::Starting, &game.id);
        let me = self.clone();
        std::thread::spawn(move || {
            if child.wait().is_ok_and(|status| status.success()) {
                if let Some(r) = ps2 {
                    r.clean_exit();
                }
            }
            me.finish(token);
        });
        let (me, id) = (self.clone(), game.id.clone());
        std::thread::spawn(move || {
            process::wait_game(pid, Duration::from_secs(25));
            {
                let _turn = me.turn.lock();
                let ready = |s: &mut Session| s.token == token && !s.interrupted;
                if me.with(&id, State::Running, ready) != Some(true) {
                    return;
                }
                me.host.cover(Phase::Ready, &id);
            }
            process::front(pid);
        });
        Ok(())
    }

    fn finish(&self, token: u64) {
        let ended = {
            let mut sessions = self.sessions.lock();
            sessions.iter().position(|s| s.token == token).map(|i| sessions.remove(i))
        };
        let Some(mut s) = ended else { return };
        s.stop_clock();
        if let Some(device) = &s.device {
            displays::reset_mode(device);
        }
        self.host.exited(Exit { game: s.game, profile: s.profile, played_ms: s.played_ms, error: None });
        self.host.sessions_changed();
        // Only now is the play time recorded, which is what `close` waits for.
        let _sessions = self.sessions.lock();
        self.ended.notify_all();
    }

    /// Freezes the running game and hands the screen back to Couchbox.
    pub fn suspend(&self, game: &str) {
        let suspended = {
            let _turn = self.turn.lock();
            self.with(game, State::Running, |s| {
                s.stop_clock();
                s.state = State::Suspended;
                s.interrupted = true;
                s.suspended_at = Some(now_ms());
                (s.pid, s.device.take())
            })
        };
        let Some((pid, device)) = suspended else { return };
        self.host.sessions_changed();
        process::suspend(pid);
        if let Some(device) = device {
            displays::reset_mode(&device);
        }
    }

    pub fn resume(&self, game: &str) -> bool {
        if let Some(active) = self.active().filter(|a| a != game) {
            self.suspend(&active);
        }
        let Some(settings) = self.with(game, State::Suspended, |s| s.settings.clone()) else { return false };
        let device = self.apply_mode(&settings);
        let pid = self.with(game, State::Suspended, |s| {
            s.state = State::Running;
            s.active_since = Some(now_ms());
            s.suspended_at = None;
            s.device = device.clone();
            s.pid
        });
        let Some(pid) = pid else {
            // It ended or was closed in the meantime.
            if let Some(device) = device {
                displays::reset_mode(&device);
            }
            return false;
        };
        self.host.cover(Phase::Resuming, game);
        process::resume(pid);
        {
            let _turn = self.turn.lock();
            if self.with(game, State::Running, |_| ()).is_none() {
                return false;
            }
            self.host.cover(Phase::Ready, game);
        }
        process::front(pid);
        self.host.sessions_changed();
        true
    }

    /// Closes a game the polite way so emulators can write their resume state.
    /// Returns once it is gone and its play time is recorded.
    pub fn close(&self, game: &str) {
        let closing = {
            let _turn = self.turn.lock();
            let mut sessions = self.sessions.lock();
            let Some(s) = sessions.iter_mut().find(|s| s.game.id == game) else { return };
            s.stop_clock();
            let first = s.state != State::Closing;
            s.state = State::Closing;
            (s.token, s.pid, first)
        };
        let (token, pid, first) = closing;
        if first {
            self.host.sessions_changed();
            self.host.cover(Phase::Closing, game);
            process::close(pid, Duration::from_secs(12));
        }
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut sessions = self.sessions.lock();
        while sessions.iter().any(|s| s.token == token) {
            if self.ended.wait_until(&mut sessions, deadline).timed_out() {
                break;
            }
        }
    }

    pub fn close_all(&self) {
        let games: Vec<String> = self.list().into_iter().map(|s| s.game_id).collect();
        std::thread::scope(|scope| {
            for g in &games {
                scope.spawn(|| self.close(g));
            }
        });
    }

    /// Couchbox is quitting: don't leave frozen processes behind.
    pub fn thaw(&self) {
        for s in self.sessions.lock().iter().filter(|s| s.state == State::Suspended) {
            process::resume(s.pid);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn config(patch: Value) -> Config {
        let mut c = Config::default();
        c.0.extend(patch.as_object().unwrap().clone());
        c
    }

    /// Installs an empty exe for every path given, and points the config at the folder.
    fn install(files: &[&str], patch: Value) -> (tempfile::TempDir, Config) {
        let dir = tempfile::tempdir().unwrap();
        for f in files {
            let f = dir.path().join(f);
            std::fs::create_dir_all(f.parent().unwrap()).unwrap();
            std::fs::write(f, "").unwrap();
        }
        let mut c = config(patch);
        c.0.insert("emulatorRoot".into(), json!(dir.path().to_str().unwrap()));
        (dir, c)
    }

    fn game(system: &str) -> Game {
        Game { id: "g".into(), system: system.into(), file: "/roms/a game.iso".into(), ..Default::default() }
    }

    fn args(c: &Config, g: &Game, dir: &Path) -> Vec<String> {
        build_command(c, g, dir, |_, _| Ok(String::new())).unwrap().args
    }

    #[test]
    fn cemu_launches_fullscreen_and_protects_the_mlc() {
        let (dir, c) = install(&["Cemu/Cemu.exe"], json!({}));
        let mut g = game("wiiu");
        g.file = "/roms/A Game.wua".into();
        assert_eq!(args(&c, &g, dir.path()), ["-f", "-g", "/roms/A Game.wua"]);
        assert!(protected("cemu"));
    }

    #[test]
    fn ps3_sessions_are_opt_in_and_preserve_the_boot_path() {
        let (dir, c) = install(&["RPCS3/rpcs3.exe"], json!({}));
        let supported = || emulator_status(&c).into_iter().find(|e| e.id == "rpcs3").unwrap().supports_scale;
        assert!(!supported());
        std::fs::write(dir.path().join("RPCS3/couchbox-api-v1.txt"), "1").unwrap();
        assert!(supported());
        let mut g = game("ps3");
        g.file = "/PS3/Two words/PS3_GAME/USRDIR/EBOOT.BIN".into();
        assert_eq!(args(&c, &g, dir.path()), ["--no-gui", "--fullscreen", &g.file]);
        for (scale, value) in [(0, None), (100, Some("100")), (150, Some("150")), (300, Some("300")), (999, None)] {
            let mut cmd = Command::new("rpcs3.exe");
            configure_rpcs3(&mut cmd, &json!({"rpcs3Scale":scale}));
            let env: std::collections::BTreeMap<_, _> = cmd.get_envs().collect();
            assert_eq!(env[std::ffi::OsStr::new("COUCHBOX_RPCS3_SESSION")], Some(std::ffi::OsStr::new("1")));
            assert_eq!(env[std::ffi::OsStr::new("COUCHBOX_RPCS3_SCALE")], value.map(std::ffi::OsStr::new));
        }
    }

    #[test]
    fn switch_generations_ignore_stale_overrides_and_never_fall_back() {
        let settings = json!({
            "systems": {"switch":{"emulator":"lichiibox"}, "switch2":{"emulator":"eden"}},
            "gameSettings":{"g":{"emulator":"ryujinx"}}
        });
        let (dir, c) = install(&["Eden/eden.exe", "Lichiibox/Lichiibox.exe"], settings);
        for (system, expected) in [("switch","eden"), ("switch2","lichiibox")] {
            let mut g = game(system);
            g.file = "/roms/Æble & Måne.xci".into();
            assert_eq!(system_emulator(&c, system), expected);
            let cmd = build_command(&c, &g, dir.path(), |_, _| Ok(String::new())).unwrap();
            assert_eq!(cmd.emulator, expected);
            assert_eq!(cmd.args, ["-f", "-g", &g.file]);
        }
        std::fs::remove_file(dir.path().join("Eden/eden.exe")).unwrap();
        assert!(build_command(&c, &game("switch"), dir.path(), |_, _| Ok(String::new())).is_err());
    }

    #[test]
    fn command_lines_match_the_electron_version() {
        let files = ["Dolphin-x64/Dolphin.exe", "DuckStation/duckstation-qt.exe", "xemu/xemu.exe"];
        let settings = json!({ "gameSettings": { "g": { "scale": 3, "extraArgs": "--one \"two words\"" } } });
        let (dir, c) = install(&files, settings);
        assert_eq!(args(&c, &game("gc"), dir.path()), [
            "--one", "two words", "-b", "-C", "Dolphin.Display.Fullscreen=True", "-C", "Dolphin.Display.RenderToMain=False",
            "-C", "Dolphin.Interface.ConfirmStop=False", "-C", "GFX.Settings.InternalResolution=3", "-e", "/roms/a game.iso",
        ]);
        assert_eq!(args(&c, &game("ps1"), dir.path()), ["--one", "two words", "-batch", "-nogui", "-fullscreen", "-resume", "--", "/roms/a game.iso"]);
        let (dir, c) = install(&files, json!({ "quickResume": false, "emulators": { "xemu": { "args": ["-x", "{romdir}", "-y", "{unknown}", "{rom}"] } } }));
        assert_eq!(args(&c, &game("ps1"), dir.path()), ["-batch", "-nogui", "-fullscreen", "--", "/roms/a game.iso"]);
        assert_eq!(args(&c, &game("xbox"), dir.path()), ["-x", "/roms", "/roms/a game.iso"]);
    }

    #[test]
    fn retroarch_gets_its_core_and_the_profile_folders() {
        let (dir, c) = install(&["RetroArch/retroarch.exe", "RetroArch/cores/snes9x_libretro.dll"], json!({}));
        let cmd = build_command(&c, &game("snes"), dir.path(), |id, _| { assert_eq!(id, "retroarch"); Ok("x = \"1\"\n".into()) }).unwrap();
        assert_eq!((cmd.args[0].as_str(), cmd.args[1].as_str(), cmd.args[3].as_str()), ("-f", "--appendconfig", "-L"));
        assert!(cmd.args[4].ends_with("snes9x_libretro.dll"));
        assert_eq!(std::fs::read_to_string(&cmd.args[2]).unwrap(), "savestate_auto_save = \"true\"\nsavestate_auto_load = \"true\"\nx = \"1\"\n");
        let missing = build_command(&c, &game("nes"), dir.path(), |_, _| panic!("saves must not be touched")).unwrap_err();
        assert!(missing.contains("mesen_libretro.dll is missing"));
        assert!(build_command(&c, &game("ps2"), dir.path(), |_, _| Ok(String::new())).unwrap_err().starts_with("PCSX2 is not installed"));
    }

    #[cfg(unix)]
    mod sessions {
        use super::*;

        #[derive(Default)]
        struct Host {
            phases: Mutex<Vec<Phase>>,
            exits: Mutex<Vec<(String, i64)>>,
        }
        impl LauncherHost for Host {
            fn cover(&self, phase: Phase, _: &str) {
                self.phases.lock().push(phase);
            }
            fn sessions_changed(&self) {}
            fn exited(&self, e: Exit) {
                self.exits.lock().push((e.game.id, e.played_ms));
            }
            fn prepare(&self, _: &Config, _: &str, _: &str, _: &str) -> Result<String> {
                Ok(String::new())
            }
            fn output(&self) -> Option<Display> {
                displays::all().pop()
            }
        }

        fn setup(slots: u32) -> (tempfile::TempDir, Arc<Host>, Arc<Launcher>, Config) {
            let dir = tempfile::tempdir().unwrap();
            let host = Arc::new(Host::default());
            let launcher = Launcher::new(host.clone(), dir.path().into());
            let c = config(json!({ "quickResumeSlots": slots, "emulators": { "dolphin": { "path": "/bin/sleep", "args": ["30"] } } }));
            (dir, host, launcher, c)
        }
        fn named(id: &str) -> Game {
            Game { id: id.into(), ..game("gc") }
        }

        #[test]
        fn suspended_ps2_game_retains_its_memory_cards_and_slot() {
            let (_dir, _host, l, mut c) = setup(1);
            c.0.insert("emulators".into(), json!({"pcsx2": {"path": "/bin/sleep", "args": ["30"]}}));
            let ps2 = game("ps2");
            l.launch(&c, &ps2, "p").unwrap();
            l.suspend(&ps2.id);
            assert!(l.launch(&c, &Game { id: "other".into(), ..game("ps2") }, "p").is_err());
            assert!(l.launch(&c, &named("other"), "p").unwrap_err().contains("full"));
            assert!(l.resume(&ps2.id));
            l.close_all();
        }

        #[test]
        fn switch_sessions_survive_rotation_and_do_not_share_a_nand() {
            let (_dir, _host, l, mut c) = setup(2);
            c.0.insert("emulators".into(), json!({
                "eden": {"path": "/bin/sleep", "args": ["30"]},
                "lichiibox": {"path": "/bin/sleep", "args": ["30"]}
            }));
            let a = Game { id: "a".into(), ..game("switch") };
            let b = Game { id: "b".into(), ..game("switch2") };
            l.launch(&c, &a, "p").unwrap();
            l.launch(&c, &b, "p").unwrap();
            assert!(l.launch(&c, &Game { id: "c".into(), ..game("switch") }, "p").is_err());
            assert!(l.launch(&c, &named("d"), "p").unwrap_err().contains("full"));
            assert_eq!(l.active().as_deref(), Some("b"));
            l.launch(&c, &a, "p").unwrap();
            assert_eq!(l.active().as_deref(), Some("a"));
            assert_eq!(l.list().len(), 2);
            l.close_all();
        }

        #[test]
        fn going_home_during_startup_cannot_hide_couchbox_again() {
            let (_dir, host, l, c) = setup(3);
            l.launch(&c, &named("a"), "p").unwrap();
            l.suspend("a");
            std::thread::sleep(Duration::from_millis(1700));
            assert_eq!(*host.phases.lock(), [Phase::Starting]);
            assert!(l.resume("a"));
            assert_eq!(*host.phases.lock(), [Phase::Starting, Phase::Resuming, Phase::Ready]);
            l.close("a");
            assert_eq!(host.exits.lock().len(), 1, "close returns once play time is recorded");
        }

        #[test]
        fn suspended_time_is_not_play_time_and_the_oldest_game_makes_room() {
            let (_dir, host, l, c) = setup(1);
            l.launch(&c, &named("a"), "p").unwrap();
            l.launch(&c, &named("b"), "p").unwrap(); // one slot: a makes room
            assert_eq!(l.active().as_deref(), Some("b"));
            std::thread::sleep(Duration::from_millis(600));
            l.suspend("b");
            l.launch(&c, &named("c"), "p").unwrap();
            assert_eq!(l.list().iter().map(|s| s.game_id.as_str()).collect::<Vec<_>>(), ["c"]);
            let exits = host.exits.lock().clone();
            assert_eq!(exits.iter().map(|e| e.0.as_str()).collect::<Vec<_>>(), ["a", "b"]);
            assert!(exits[0].1 < 400 && exits[1].1 >= 600, "{exits:?}");
            l.close_all();
            assert!(l.list().is_empty());
        }

        #[test]
        fn a_missing_program_reports_an_error_and_leaves_no_session() {
            let (dir, host, l, _) = setup(3);
            let broken = dir.path().join("broken");
            std::fs::write(&broken, "not a program").unwrap();
            let c = config(json!({ "emulators": { "dolphin": { "path": broken.to_str() } } }));
            assert!(l.launch(&c, &named("a"), "p").is_err());
            assert!(l.list().is_empty() && host.phases.lock().is_empty());
        }
    }
}
