//! Holds everything together: the window, the library, running games and the Guide.
use crate::artwork::ArtworkQueue;
use crate::displays::{self, Display};
use crate::emulators::{self, SYSTEMS};
use crate::launcher::{emulator_status, system_emulator, EmulatorStatus, Exit, Launcher, LauncherHost, Phase};
use crate::metadata::{Http, Metadata};
use crate::nas::{NasStatus, NasSync};
use crate::overlay::{self, Overlay};
use crate::pc_session::{Command, PcHost, PcSession, Watcher};
use crate::ports::{self, Port};
use crate::profiles::{PlayTime, Profiles};
use crate::saves::SaveManager;
use crate::scanner::{scan_library, system_folder, Game};
use crate::smart_launch::{shortcut_for, Output};
use crate::store::{default_config, Config, JsonFile};
use crate::stores::{self, Locations, SteamMonitor, Transfer, STORES};
use crate::tracker::Stage;
use crate::updates::Updates;
use crate::util::{env_dir, log, now_ms, open_log, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::utils::config::Color;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Library {
    pub games: Vec<Game>,
    pub scanned_at: Option<i64>,
}

/// Everything that lives in files. Never hold this while waiting for something.
pub struct Data {
    pub config: JsonFile<Config>,
    pub library: JsonFile<Library>,
    pub meta: JsonFile<Map<String, Value>>,
    pub profiles: Profiles,
}

impl Data {
    fn open(dir: &Path) -> Self {
        let mut config = JsonFile::<Config>::open(dir.join("config.json"), default_config());
        config.data.complete();
        Self {
            config,
            library: JsonFile::open(dir.join("library.json"), json!({ "games": [], "scannedAt": null })),
            meta: JsonFile::open(dir.join("metadata.json"), json!({})),
            profiles: Profiles::open(dir),
        }
    }

    pub fn flush(&mut self) {
        self.config.flush();
        self.library.flush();
        self.meta.flush();
        self.profiles.flush();
    }

    pub fn game(&self, id: &str) -> Option<Game> {
        self.library.data.games.iter().find(|g| g.id == id).cloned()
    }

    /// The PC ports in the library that are still where they were found.
    pub fn ports(&self) -> Vec<Port> {
        self.library.data.games.iter().filter_map(Port::of).collect()
    }

    /// Per-profile save folders are used when there's more than one profile, or saves sync to a NAS.
    pub fn managed_saves(&self) -> bool {
        let c = &self.config.data;
        c.enabled("separateSaves") && (self.profiles.list().len() > 1 || c.is_true(&["nas", "enabled"]))
    }

    pub fn game_view(&mut self, g: &Game) -> Value {
        let meta = self.meta.data.get(&g.id).cloned().unwrap_or(Value::Null);
        let profile = &self.profiles.current().data;
        let playtime = profile.playtime.get(&g.id).copied().unwrap_or_default();
        let favorite = profile.favorites.contains(&g.id);
        let mut settings = self.config.data.game(&g.id);
        if !settings.is_object() {
            settings = json!({});
        }
        settings["favorite"] = favorite.into();
        let cached = |key: &str| meta[key].as_str().map(|f| media_url("cache", f));
        let local = |file: &Option<String>| file.as_ref().map(|f| media_url("local", f));
        let mut view = serde_json::to_value(g).unwrap_or_default();
        let title = meta["title"].as_str().filter(|_| meta["found"] == true).unwrap_or(&g.name);
        view["title"] = title.into();
        view["cover"] = cached("cover").or_else(|| local(&g.local_art)).into();
        // A port's own pictures are there for when IGDB has none.
        let (own, found) = (local(&g.local_hero), cached("hero"));
        view["hero"] = if g.system == ports::SYSTEM { found.or(own) } else { own.or(found) }.into();
        view["logo"] = local(&g.local_logo).into();
        view["playtime"] = json!(playtime);
        view["settings"] = settings;
        if let Some(flag) = shortcut_for(g) {
            view["launcherSkip"] = flag.into();
        }
        view["meta"] = meta;
        view
    }
}

/// Addresses served by `serve_media`. Windows' web view needs its own form.
fn media_url(kind: &str, file: &str) -> String {
    let encoded: String = file
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { char::from(b).to_string() } else { format!("%{b:02X}") })
        .collect();
    let origin = if cfg!(windows) { "http://media.localhost" } else { "media://localhost" };
    format!("{origin}/{kind}/{encoded}")
}

fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| text.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Guide {
    #[serde(skip_serializing_if = "Option::is_none")]
    game_id: Option<String>,
    pc: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    stage: Option<&'static str>,
}

fn stage_name(stage: Stage) -> &'static str {
    match stage {
        Stage::Starting => "starting",
        Stage::Launcher => "launcher",
        Stage::Loading => "loading",
        Stage::Playing | Stage::End => "playing",
    }
}

pub struct App {
    handle: AppHandle,
    window: OnceLock<WebviewWindow>,
    pub data: Mutex<Data>,
    pub saves: SaveManager,
    pub nas: NasSync,
    metadata: Metadata,
    launcher: OnceLock<Arc<Launcher>>,
    pc: OnceLock<Arc<PcSession>>,
    pub updates: Arc<Updates>,
    pub overlay: Overlay,
    pads: Mutex<Value>,
    hold_ms: Arc<AtomicU64>,

    scanning: Mutex<()>,
    locations: Mutex<Option<Locations>>,
    steam: Mutex<SteamMonitor>,
    batch: Mutex<Option<Arc<ArtworkQueue>>>,
    /// Look for missing info again once the current batch is done.
    batch_again: AtomicBool,
    notices: Mutex<Vec<String>>,

    guide: Mutex<Option<Guide>>,
    guide_busy: AtomicBool,
    launching: AtomicBool,
    /// The loading screen is up, above everything.
    covering: AtomicBool,
    visible: AtomicBool,
    loaded: AtomicBool,
    started: AtomicBool,
    nas_pending: AtomicBool,
}

/// Runs work in the background with the app at hand.
pub fn background(app: &Arc<App>, delay: Duration, work: impl FnOnce(Arc<App>) + Send + 'static) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(delay);
        work(app)
    });
}

const NOW: Duration = Duration::ZERO;

/// Clears a flag when a piece of work is over, however it ends.
struct Busy<'a>(&'a AtomicBool);
impl<'a> Busy<'a> {
    fn start(flag: &'a AtomicBool) -> Option<Self> {
        (!flag.swap(true, SeqCst)).then_some(Self(flag))
    }
}
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, SeqCst);
    }
}

// ---------- window ----------

impl App {
    pub fn send(&self, channel: &str, payload: impl Serialize + Clone) {
        if let Err(e) = self.handle.emit("couchbox", (channel, payload)) {
            log(format!("[window] {channel}: {e}"));
        }
    }

    pub fn toast(&self, kind: &str, text: &str) {
        self.send("toast", json!({ "kind": kind, "text": text }));
    }

    pub fn launcher(&self) -> &Arc<Launcher> {
        self.launcher.get().expect("set at startup")
    }

    pub fn pc(&self) -> &Arc<PcSession> {
        self.pc.get().expect("set at startup")
    }

    pub fn handle(&self) -> &AppHandle {
        &self.handle
    }

    pub fn guide_open(&self) -> bool {
        self.guide.lock().is_some()
    }

    /// Couchbox itself is in front of the game.
    pub fn on_screen(&self) -> bool {
        self.visible.load(SeqCst) || self.covering.load(SeqCst)
    }

    fn display(&self) -> Option<Display> {
        let id = self.data.lock().config.data.display_id();
        displays::selected(&displays::all(), id).cloned()
    }

    /// Puts the window on its screen, full screen. Does nothing if it is already there.
    fn position(&self, window: &WebviewWindow) {
        if cfg!(debug_assertions) || !cfg!(windows) {
            return;
        }
        let Some(d) = self.display() else { return };
        let at = window.outer_position().is_ok_and(|p| (p.x, p.y) == (d.x, d.y));
        let sized = window.outer_size().is_ok_and(|s| (s.width, s.height) == (d.mode.width, d.mode.height));
        if at && sized && window.is_fullscreen().unwrap_or(false) {
            return;
        }
        let _ = window.set_fullscreen(false);
        let _ = window.set_position(PhysicalPosition::new(d.x, d.y));
        let _ = window.set_fullscreen(true);
    }

    pub fn bring_to_front(self: &Arc<Self>) {
        let Some(window) = self.window.get() else { return };
        let _ = window.unminimize();
        self.position(window);
        self.show(window);
        self.flush_notices();
        background(self, Duration::from_millis(800), |app| {
            if !app.covering.load(SeqCst) {
                let _ = app.window.get().map(|w| w.set_always_on_top(false));
            }
        });
    }

    fn show(&self, window: &WebviewWindow) {
        self.visible.store(true, SeqCst);
        let _ = window.set_always_on_top(true);
        let _ = window.show();
        let _ = window.set_focus();
        // The controller only reaches the page while the page itself has focus.
        let _ = AsRef::<tauri::Webview>::as_ref(window).set_focus();
    }

    fn hide(&self) {
        let Some(window) = self.window.get() else { return };
        self.visible.store(false, SeqCst);
        let _ = window.set_always_on_top(false);
        let _ = window.hide();
    }

    /// Keeps Couchbox on top while a game starts or closes, then steps aside.
    fn cover(&self, phase: Phase, game: &str) {
        self.send("cover", json!({ "phase": phase, "gameId": game }));
        match phase {
            Phase::Ready => {
                self.covering.store(false, SeqCst);
                self.hide();
            }
            Phase::Done => self.covering.store(false, SeqCst),
            _ => {
                self.covering.store(true, SeqCst);
                if let Some(window) = self.window.get() {
                    self.show(window);
                }
            }
        }
    }

    pub fn minimize(&self) {
        let _ = self.window.get().map(|w| w.minimize());
    }

    pub fn select_screen(self: &Arc<Self>, id: Option<i64>) -> Result<()> {
        if id.is_some_and(|id| !displays::all().iter().any(|d| d.id == id)) {
            return Err("Display disconnected".into());
        }
        {
            let mut data = self.data.lock();
            data.config.data.0.insert("displayId".into(), json!(id));
            data.config.save();
        }
        if let Some(window) = self.window.get() {
            self.position(window);
        }
        Ok(())
    }

    /// Follows screens being connected, disconnected or changed.
    fn watch_displays(self: &Arc<Self>) {
        background(self, NOW, |app| {
            let mut known = displays::all();
            loop {
                std::thread::sleep(Duration::from_secs(1));
                let now = displays::all();
                if now == known {
                    continue;
                }
                known = now;
                // Windows moves things around for a moment after a change.
                std::thread::sleep(Duration::from_millis(350));
                if app.visible.load(SeqCst) {
                    if let Some(window) = app.window.get() {
                        app.position(window);
                    }
                }
                app.send("displays", app.display_state());
            }
        });
    }

    fn display_state(&self) -> Value {
        let id = self.data.lock().config.data.display_id();
        displays::state(&displays::all(), id)
    }

    fn next_screen(self: &Arc<Self>) {
        if !self.visible.load(SeqCst) || self.covering.load(SeqCst) || self.playing() {
            return;
        }
        let all = displays::all();
        let current = self.display().and_then(|c| all.iter().position(|d| d.id == c.id));
        if let Some(i) = current.filter(|_| all.len() > 1) {
            if self.select_screen(Some(all[(i + 1) % all.len()].id)).is_ok() {
                self.send("state", self.state());
            }
        }
    }

    // ---------- state ----------

    pub fn state(&self) -> Value {
        let displays = self.display_state();
        let sessions = self.launcher().list();
        let nas = self.nas.status();
        let pads = self.pads.lock().clone();
        let mut data = self.data.lock();
        let emulators = emulator_status(&data.config.data);
        let ports = data.ports();
        let config = &data.config.data;
        let mut systems: Vec<Value> = SYSTEMS
            .iter()
            .map(|s| {
                let emulator = system_emulator(config, s.id);
                let installed = emulators.iter().any(|e| e.id == emulator && e.path.is_some());
                json!({ "id": s.id, "name": s.name, "color": s.color, "emulator": emulator, "folder": system_folder(config, s.id), "installed": installed })
            })
            .collect();
        systems.extend(STORES.iter().map(|s| {
            let installed = data.library.data.games.iter().any(|g| g.system == s.id);
            json!({ "id": s.id, "name": s.name, "color": s.color, "emulator": "", "folder": "", "installed": installed })
        }));
        let games = data.library.data.games.clone();
        let games: Vec<Value> = games.iter().map(|g| data.game_view(g)).collect();
        let saves = data.managed_saves().then(|| self.saves.status(&data.config.data, &emulators, &ports));
        json!({
            "config": data.config.data,
            "activeDisplay": displays["activeDisplay"],
            "displays": displays["displays"],
            "systems": systems,
            "emulators": emulators,
            "games": games,
            "sessions": sessions,
            "profiles": data.profiles.list(),
            "activeProfile": data.profiles.active_id(),
            "nas": nas,
            "saves": saves,
            "pads": pads,
            "platform": if cfg!(windows) { "win32" } else { std::env::consts::OS },
            "version": self.handle.package_info().version.to_string(),
        })
    }

    pub fn game_view(&self, id: &str) -> Value {
        let mut data = self.data.lock();
        data.game(id).map_or(Value::Null, |g| data.game_view(&g))
    }

    /// Something is being played, or a PC game is being tracked.
    fn playing(&self) -> bool {
        self.pc().current().is_some() || self.launcher().active().is_some()
    }

    // ---------- library ----------

    pub fn rescan(self: &Arc<Self>, pc_only: bool) -> Value {
        let guard = match self.scanning.try_lock() {
            Some(g) => g,
            None => {
                let g = self.scanning.lock();
                if pc_only {
                    drop(g);
                    return self.state();
                }
                g
            }
        };
        let (config, old) = {
            let data = self.data.lock();
            (data.config.data.clone(), data.library.data.games.clone())
        };
        let mut games = if pc_only { old.iter().filter(|g| !g.pc).cloned().collect() } else { scan_library(&config) };
        if cfg!(windows) || config.text(&["steamRoot"]).is_some() {
            let locations = stores::locations(&config);
            games.extend(stores::scan_stores(&locations));
            *self.locations.lock() = Some(locations);
        }
        games.extend(ports::scan(config.text(&["portRoot"]).unwrap_or_default()));
        {
            let mut data = self.data.lock();
            let first = data.library.data.scanned_at.is_none();
            for g in &mut games {
                let known = old.iter().find(|o| o.id == g.id).map(|o| o.added_at);
                g.added_at = known.unwrap_or(if first { 0 } else { now_ms() });
            }
            data.library.data = Library { games, scanned_at: Some(now_ms()) };
            data.library.save();
        }
        drop(guard);
        let state = self.state();
        self.send("state", &state);
        self.auto_metadata();
        state
    }

    pub fn auto_metadata(self: &Arc<Self>) {
        let wanted = {
            let data = self.data.lock();
            data.config.data.enabled("autoMetadata") && data.config.data.igdb().is_some()
        };
        if wanted && self.start_batch(false).is_ok_and(|(_, new)| !new) {
            self.batch_again.store(true, SeqCst);
        }
    }

    /// Fetches missing info for every game and waits for the result.
    pub fn fetch_all_metadata(self: &Arc<Self>, force: bool) -> Value {
        match self.start_batch(force) {
            Ok((queue, _)) => queue.wait(),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    /// Returns the batch that is running, and whether this call started it.
    fn start_batch(self: &Arc<Self>, force: bool) -> Result<(Arc<ArtworkQueue>, bool)> {
        let mut batch = self.batch.lock();
        if let Some(running) = &*batch {
            return Ok((running.clone(), false));
        }
        let todo = {
            let data = self.data.lock();
            data.config.data.igdb().ok_or("Add your IGDB client ID and secret in Settings first.")?;
            data.library.data.games.iter().filter(|g| force || !data.meta.data.contains_key(&g.id)).cloned().collect()
        };
        let queue = Arc::new(ArtworkQueue::new(todo));
        *batch = Some(queue.clone());
        let q = queue.clone();
        background(self, NOW, move |app| {
            let result = q.run(
                |g| app.fetch_metadata(g, force),
                |g, done, total| app.send("meta-progress", json!({ "done": done, "total": total, "game": app.game_view(&g.id) })),
            );
            *app.batch.lock() = None;
            app.send("batch-ended", Value::Null);
            if let Some(e) = result["error"].as_str() {
                app.toast("error", e);
            } else if result["cancelled"] == true {
                app.toast("info", "Artwork queue cancelled");
            } else if result["count"] != 0 {
                app.notice(format!("Game info finished · {} checked", result["count"]));
            }
            if app.batch_again.swap(false, SeqCst) && result["ok"] == true && result["cancelled"] != true {
                app.auto_metadata();
            }
        });
        Ok((queue, true))
    }

    pub fn fetch_metadata(&self, game: &Game, force: bool) -> Result<()> {
        let igdb = {
            let data = self.data.lock();
            if !force && data.meta.data.contains_key(&game.id) {
                return Ok(());
            }
            data.config.data.igdb()
        };
        let Some(igdb) = igdb else { return Ok(()) };
        // IGDB lists Windows as platform 6. It knows most ports by the console they came from.
        let platform = if let Some(port) = Port::of(game) { port.igdb } else if game.pc { 6 } else { emulators::system(&game.system).map_or(0, |s| s.igdb) };
        let meta = self.metadata.fetch(&game.id, &game.name, platform, &igdb)?;
        let mut data = self.data.lock();
        data.meta.data.insert(game.id.clone(), meta);
        data.meta.save();
        Ok(())
    }

    pub fn control_queue(&self, action: &str, id: &str) {
        let batch = self.batch.lock().clone();
        if let Some(batch) = batch {
            batch.control(action, id);
        }
    }

    // ---------- downloads and notices ----------

    pub fn downloads(self: &Arc<Self>) -> Vec<Value> {
        let mut all = self.poll_steam();
        let batch = self.batch.lock().clone();
        all.extend(batch.map(|b| b.entries()).unwrap_or_default());
        let view = |t: Transfer| {
            let mut view = json!(t);
            for (key, file) in ["cover", "hero", "logo"].iter().zip(&t.art) {
                view[key] = file.as_ref().map(|f| media_url("local", f)).into();
            }
            view
        };
        all.into_iter().map(view).collect()
    }

    fn poll_steam(self: &Arc<Self>) -> Vec<Transfer> {
        let Some(root) = self.locations.lock().as_ref().map(|l| l.steam.clone()) else { return Vec::new() };
        let (active, finished) = self.steam.lock().poll(&root);
        if !finished.is_empty() {
            for name in finished {
                self.notice(format!("{name} · Steam download complete"));
            }
            background(self, NOW, |app| {
                app.rescan(true);
            });
        }
        active
    }

    /// Shown now, or once Couchbox is back on screen.
    fn notice(&self, text: String) {
        self.notices.lock().push(text);
        self.flush_notices();
    }

    fn flush_notices(&self) {
        if !self.visible.load(SeqCst) || self.covering.load(SeqCst) {
            return;
        }
        let waiting = std::mem::take(&mut *self.notices.lock());
        match waiting.len() {
            0 => {}
            1..=3 => self.toast("info", &waiting.join(" · ")),
            n => self.toast("info", &format!("{n} downloads finished")),
        }
    }

    // ---------- playing ----------

    pub fn launch(self: &Arc<Self>, id: &str) -> Value {
        let failed = |e: &str| json!({ "ok": false, "error": e });
        let (game, config, profile) = {
            let data = self.data.lock();
            let Some(game) = data.game(id) else { return failed("Game not found. Try rescanning.") };
            (game, data.config.data.clone(), data.profiles.active_id())
        };
        let running = "A game is already starting or running.";
        let Some(_busy) = Busy::start(&self.launching) else { return failed(running) };
        if self.guide.lock().is_some() || self.guide_busy.load(SeqCst) || self.playing() {
            return failed(running);
        }
        let result = if game.pc {
            self.port_saves(&game, &profile).and_then(|()| self.pc().launch(&game, &profile, &config.game(&game.id)))
        } else {
            self.launcher().launch(&config, &game, &profile)
        };
        match result {
            Ok(()) => {
                if !game.pc {
                    self.send("game-started", json!({ "gameId": game.id, "startedAt": now_ms() }));
                }
                json!({ "ok": true })
            }
            Err(e) => {
                log(format!("[launch] {}: {e}", game.name));
                failed(&e)
            }
        }
    }

    /// Before a port starts: put this profile's saves in place. Never while it
    /// is open, because it was left running from Home and still uses them.
    fn port_saves(&self, game: &Game, profile: &str) -> Result<()> {
        match Port::of(game) {
            Some(port) if self.data.lock().managed_saves() && !port.is_running() => self.saves.link_port(&port, profile),
            _ => Ok(()),
        }
    }

    /// A port that is open, played or left running from Home. Its saves must stay put.
    pub fn open_port(&self) -> Option<String> {
        let ports = self.data.lock().ports();
        ports.into_iter().find(Port::is_running).map(|p| p.name)
    }

    fn record(self: &Arc<Self>, exit: Exit) {
        let id = exit.game.id.clone();
        {
            let mut guide = self.guide.lock();
            if guide.as_ref().is_some_and(|g| g.game_id.as_ref() == Some(&id)) {
                *guide = None;
                self.send("guide", Value::Null);
            }
        }
        let seconds = (exit.played_ms as f64 / 1000.0).round() as i64;
        // Ignore launches that died instantly (bad path, crash on boot).
        if seconds >= 10 {
            let mut data = self.data.lock();
            let profile = data.profiles.data(&exit.profile);
            let time: &mut PlayTime = profile.data.playtime.entry(id.clone()).or_default();
            time.seconds += seconds;
            time.sessions += 1;
            time.last_played = Some(now_ms());
            profile.save();
        }
        if seconds >= 10 || self.nas_pending.load(SeqCst) {
            background(self, Duration::from_secs(3), |app| {
                app.sync_nas();
            });
        }
        if !self.playing() {
            self.covering.store(false, SeqCst);
            self.bring_to_front();
            self.cover(Phase::Done, &id);
        }
        self.send("game-ended", json!({ "gameId": id, "seconds": seconds, "error": exit.error, "game": self.game_view(&id) }));
    }

    /// Back + Start or Guide: suspend whatever is playing and show Couchbox.
    fn preview(&self) {
        #[cfg(windows)]
        if let (Some(id),Some(pid))=(self.launcher().active(), self.launcher().active_pid()){
            if let Some(pixels)=crate::win::preview::capture(pid){
                self.send("session-preview",json!({"id":id,"pixels":pixels}));
            }
        }
    }

    fn go_home(self: &Arc<Self>) {
        if self.guide.lock().is_some() {
            return self.guide_action("home");
        }
        if self.pc().current().is_some() {
            self.pc().stop();
            self.send("home", json!({}));
            return;
        }
        self.preview();
        // Show Couchbox first so the game window shrinking away is never seen.
        self.bring_to_front();
        if let Some(game) = self.launcher().active() {
            if self.data.lock().config.data.enabled("quickResume") {
                self.launcher().suspend(&game);
                if self.launcher().active().is_none() {
                    self.cover(Phase::Done, &game);
                    self.bring_to_front();
                }
            } else {
                self.launcher().close(&game);
            }
        }
        self.send("home", json!({}));
    }

    pub fn guide_action(self: &Arc<Self>, action: &str) {
        if self.covering.load(SeqCst) || self.launching.load(SeqCst) {
            return;
        }
        let Some(_busy) = Busy::start(&self.guide_busy) else { return };
        let open = self.guide.lock().take();
        let Some(previous) = open else {
            if action != "toggle" || !self.loaded.load(SeqCst) {
                return;
            }
            let pc = self.pc().current();
            let active = self.launcher().active();
            let guide = Guide {
                game_id: pc.as_ref().map(|p| p.0.clone()).or(active.clone()),
                pc: pc.is_some(),
                stage: pc.map(|p| stage_name(p.1)),
            };
            *self.guide.lock() = Some(guide.clone());
            self.preview();
            self.pc().command(Command::Pause);
            self.bring_to_front();
            if let Some(game) = active {
                self.launcher().suspend(&game);
                self.bring_to_front();
            }
            // The game may have ended in the meantime, which closes the Guide.
            if self.guide.lock().is_some() {
                self.send("guide", guide);
            }
            return;
        };
        self.send("guide", Value::Null);
        let Some(game) = previous.game_id else { return };
        if action == "home" || action == "close" {
            self.send("home", json!({}));
        }
        if previous.pc {
            if self.pc().current().is_none_or(|c| c.0 != game) {
                return;
            }
            if action == "home" {
                return self.pc().stop();
            }
            self.hide();
            match action {
                "assist" => self.pc().command(Command::Assist),
                "play" => self.pc().command(Command::Play),
                _ => {}
            }
            self.pc().command(Command::Resume);
        } else if action == "close" || (action == "home" && !self.data.lock().config.data.enabled("quickResume")) {
            self.launcher().close(&game);
        } else if action != "home" {
            self.launcher().resume(&game);
        }
    }

    // ---------- profiles, saves, NAS ----------

    pub fn emulators(&self) -> Vec<EmulatorStatus> {
        emulator_status(&self.data.lock().config.data)
    }

    pub fn link_saves(&self) {
        let emulators = self.emulators();
        let (config, profile, ports) = {
            let data = self.data.lock();
            if !data.managed_saves() {
                return;
            }
            (data.config.data.clone(), data.profiles.active_id(), data.ports())
        };
        self.saves.link_all(&config, &emulators, &profile);
        for port in ports.iter().filter(|p| !p.is_running()) {
            let _ = self.saves.link_port(port, &profile); // Logged, and tried again when it starts.
        }
    }

    /// Per-profile saves were turned off.
    pub fn unlink_saves(&self) {
        let emulators = self.emulators();
        let (config, profile, ports) = {
            let data = self.data.lock();
            (data.config.data.clone(), data.profiles.active_id(), data.ports())
        };
        self.saves.unlink_all(&config, &emulators, &profile);
        for port in &ports {
            self.saves.unlink_port(port, &profile);
        }
    }

    /// Syncs saves with the NAS, unless a game is being played right now (then later).
    pub fn sync_nas(&self) -> NasStatus {
        let path = {
            let mut data = self.data.lock();
            data.profiles.flush();
            data.config.data.nas_path().map(String::from)
        };
        let Some(path) = path else {
            self.nas.turned_off();
            return self.nas.status();
        };
        if self.playing() || self.guide.lock().as_ref().is_some_and(|g| g.game_id.is_some()) || self.open_port().is_some() {
            self.nas_pending.store(true, SeqCst);
            return self.nas.status();
        }
        self.nas_pending.store(false, SeqCst);
        self.send("nas", NasStatus { state: "syncing", ..self.nas.status() });
        let status = self.nas.sync(&path);
        if status.pulled > 0 {
            self.data.lock().profiles.reload();
            self.send("state", self.state());
        }
        self.send("nas", &status);
        status
    }

    pub fn sync_nas_soon(self: &Arc<Self>) {
        background(self, NOW, |app| {
            app.sync_nas();
        });
    }

    /// Something would be lost by restarting now.
    pub fn busy(&self) -> bool {
        self.launching.load(SeqCst)
            || self.pc().current().is_some()
            || !self.launcher().list().is_empty()
            || self.batch.lock().is_some()
            || self.nas.status().state == "syncing"
    }

    pub fn quit(&self) {
        self.handle.exit(0);
    }

    pub fn set_hold_time(&self) {
        self.hold_ms.store(self.data.lock().config.data.number("quitComboMs", 1500), SeqCst);
    }

    // ---------- startup ----------

    /// Runs once, when the page asks for the first state and is ready to listen.
    pub fn page_ready(self: &Arc<Self>) {
        self.loaded.store(true, SeqCst);
        if self.started.swap(true, SeqCst) {
            return;
        }
        self.start_controllers();
        // Scan drives and connect to the NAS behind the startup animation.
        background(self, NOW, |app| {
            let scanned = app.data.lock().library.data.scanned_at.is_some();
            app.rescan(scanned);
            loop {
                app.poll_steam();
                std::thread::sleep(Duration::from_secs(30));
            }
        });
        background(self, NOW, |app| {
            app.link_saves();
            loop {
                app.sync_nas();
                std::thread::sleep(Duration::from_secs(15 * 60));
            }
        });
        background(self, Duration::from_secs(15), |app| loop {
            if app.data.lock().config.data.enabled("autoUpdate") {
                app.updates.check();
            }
            std::thread::sleep(Duration::from_secs(6 * 3600));
        });
    }

    #[cfg(windows)]
    fn start_controllers(self: &Arc<Self>) {
        use crate::win::xinput::{start, Event};
        self.set_hold_time();
        let app = self.clone();
        let started = start(self.hold_ms.clone(), move |event| match event {
            Event::Pads(pads) => {
                *app.pads.lock() = json!(pads);
                app.send("pads", pads);
            }
            Event::Combo => background(&app, NOW, |app| app.go_home()),
            Event::Guide => background(&app, NOW, |app| app.guide_action("toggle")),
        });
        if !started {
            self.toast("error", "XInput unavailable · Use Ctrl+Alt+G for Guide");
        }
    }

    #[cfg(not(windows))]
    fn start_controllers(&self) {}
}

/// Connects running games to the app.
struct Host(Arc<App>);

impl LauncherHost for Host {
    fn cover(&self, phase: Phase, game: &str) {
        self.0.cover(phase, game);
    }
    fn sessions_changed(&self) {
        self.0.send("sessions", self.0.launcher().list());
    }
    fn exited(&self, exit: Exit) {
        self.0.record(exit);
    }
    fn prepare(&self, config: &Config, emulator: &str, exe: &str, profile: &str) -> Result<String> {
        if !self.0.data.lock().managed_saves() {
            return Ok(String::new());
        }
        if emulator == "retroarch" {
            return self.0.saves.retroarch_lines(profile);
        }
        self.0.saves.link(config, emulator, exe, profile);
        Ok(String::new())
    }
    fn output(&self) -> Option<Display> {
        self.0.display()
    }
}

impl PcHost for Host {
    fn open(&self, game: &Game, url: &str) -> Result<()> {
        // A port left running from Home: go back to it instead of starting a second copy.
        if Port::of(game).is_some_and(|p| p.is_running()) {
            return Ok(());
        }
        open(url)
    }
    fn cover(&self, phase: Phase, game: &str) {
        // A late hand-off must not hide an open Guide.
        if self.0.guide.lock().is_none() {
            self.0.cover(phase, game);
        }
    }
    fn exited(&self, exit: Exit) {
        self.0.record(exit);
    }
    fn home(&self) {
        self.0.send("home", json!({}));
    }
    fn target(&self, output: Output) -> Option<(i32, i32)> {
        let display = match output {
            Output::Game => None,
            Output::Couchbox => self.0.display(),
            Output::Display(id) => displays::selected(&displays::all(), Some(id)).cloned(),
        }?;
        Some((display.x + display.mode.width as i32 / 2, display.y + display.mode.height as i32 / 2))
    }
}

#[cfg(windows)]
pub use crate::win::system::open;
#[cfg(not(windows))]
pub fn open(_target: &str) -> Result<()> {
    Err("Games from PC stores only start on Windows.".into())
}

#[cfg(windows)]
fn watcher() -> Watcher {
    Box::new(crate::win::watcher::start)
}
#[cfg(not(windows))]
fn watcher() -> Watcher {
    Box::new(|_, _| std::sync::mpsc::channel().0)
}

/// %APPDATA%\Couchbox, shared with the Electron versions.
fn data_dir() -> PathBuf {
    if let Some(dir) = env_dir("COUCHBOX_DATA") {
        return dir.into();
    }
    let base = env_dir("APPDATA").or_else(|| env_dir("XDG_CONFIG_HOME")).or_else(|| env_dir("HOME").map(|h| format!("{h}/.config")));
    PathBuf::from(base.unwrap_or_else(|| ".".into())).join("Couchbox")
}

/// Installed with the setup program, not a loose or development copy.
fn is_installed() -> bool {
    let exe = std::env::current_exe().unwrap_or_default();
    cfg!(windows) && !cfg!(debug_assertions) && exe.with_file_name("uninstall.exe").exists()
}

pub fn start_at_sign_in(on: bool) {
    #[cfg(windows)]
    if !cfg!(debug_assertions) {
        crate::win::registry::start_at_sign_in(on);
    }
    #[cfg(not(windows))]
    let _ = on;
}

/// Serves cover art. Only cached art and files that belong to a scanned game.
fn serve_media(app: &App, path: &str) -> tauri::http::Response<Vec<u8>> {
    let answer = |status: u16, kind: &str, body: Vec<u8>| {
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", kind)
            .header("Access-Control-Allow-Origin", "*")
            .body(body)
            .expect("valid response")
    };
    let file = match path.trim_start_matches('/').split_once('/') {
        Some(("cache", name)) => {
            let name = decode(name);
            if name.contains(['/', '\\', ':']) || name.starts_with('.') {
                return answer(403, "text/plain", Vec::new());
            }
            app.metadata.media_dir.join(name)
        }
        Some(("local", file)) => {
            let file = decode(file);
            let in_library = app.data.lock().library.data.games.iter().any(|g| g.owns_art(&file));
            if !in_library && !app.steam.lock().owns_art(&file) {
                return answer(403, "text/plain", Vec::new());
            }
            file.into()
        }
        _ => return answer(404, "text/plain", Vec::new()),
    };
    let kind = match file.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase().as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    };
    std::fs::read(file).map_or_else(|_| answer(404, "text/plain", Vec::new()), |body| answer(200, kind, body))
}

fn build(handle: &AppHandle) -> Arc<App> {
    let dir = data_dir();
    let _ = std::fs::create_dir_all(&dir);
    open_log(&dir);
    let version = handle.package_info().version.to_string();
    log(format!("Couchbox {version}"));
    let fresh = !dir.join("config.json").exists();
    let mut data = Data::open(&dir);
    if fresh && is_installed() {
        data.config.data.0.insert("startOnLogin".into(), true.into());
        data.config.save();
    }
    start_at_sign_in(data.config.data.is_true(&["startOnLogin"]));
    let h = handle.clone();
    // Standard releases lack the private emulator bundle.
    let standard_updates = is_installed() && option_env!("COUCHBOX_PRIVATE_BUNDLE").is_none();
    let updates = Updates::new(version, std::env::temp_dir().join("couchbox-update"), standard_updates.then(crate::updates::from_web), move |status| {
        let _ = h.emit("couchbox", ("update", status));
        if status.phase == "ready" {
            let _ = h.emit("couchbox", ("toast", json!({ "kind": "info", "text": "Couchbox update ready · Restart from Settings" })));
        }
    });
    let app = Arc::new(App {
        handle: handle.clone(),
        window: OnceLock::new(),
        saves: SaveManager::new(&dir),
        nas: NasSync::new(data.profiles.root.clone()),
        metadata: Metadata::new(dir.join("media"), Box::new(Http::new())),
        data: Mutex::new(data),
        launcher: OnceLock::new(),
        pc: OnceLock::new(),
        updates: Arc::new(updates),
        overlay: Overlay::default(),
        pads: Mutex::new(json!([])),
        hold_ms: Arc::new(AtomicU64::new(1500)),
        scanning: Mutex::default(),
        locations: Mutex::default(),
        steam: Mutex::default(),
        batch: Mutex::default(),
        batch_again: AtomicBool::default(),
        notices: Mutex::default(),
        guide: Mutex::default(),
        guide_busy: AtomicBool::default(),
        launching: AtomicBool::default(),
        covering: AtomicBool::default(),
        visible: AtomicBool::default(),
        loaded: AtomicBool::default(),
        started: AtomicBool::default(),
        nas_pending: AtomicBool::default(),
    });
    let host = Arc::new(Host(app.clone()));
    let _ = app.launcher.set(Launcher::new(host.clone(), dir));
    let _ = app.pc.set(PcSession::new(host, watcher()));
    app
}

/// Keeps animations and controller input alive while a game covers the window.
/// Every window has to use the same arguments, or WebView2 refuses to open it.
pub const WEBVIEW_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion \
     --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding";

fn create_window(app: &Arc<App>) -> tauri::Result<()> {
    let mut builder = WebviewWindowBuilder::new(&app.handle, "main", WebviewUrl::default())
        .title("Couchbox")
        .inner_size(1280.0, 720.0)
        .decorations(cfg!(debug_assertions))
        .shadow(false)
        .background_color(Color(0x16, 0x17, 0x1a, 0xff))
        .visible(false)
        .browser_accelerator_keys(cfg!(debug_assertions))
        .general_autofill_enabled(false)
        .disable_drag_drop_handler()
        .additional_browser_args(WEBVIEW_ARGS)
        .on_navigation(|url| matches!(url.host_str(), Some("tauri.localhost" | "localhost")) || url.scheme() == "tauri");
    if let Some(d) = app.display() {
        builder = builder.position(d.x as f64, d.y as f64);
    }
    let shown = app.clone();
    let window = builder
        .on_page_load(move |_, page| {
            if page.event() == PageLoadEvent::Finished {
                background(&shown, NOW, |app| {
                    // The window is stored right after it is built, which may be a moment later.
                    while app.window.get().is_none() {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    app.bring_to_front();
                });
            }
        })
        .build()?;
    let _ = app.window.set(window);
    Ok(())
}

fn shortcuts(app: &Arc<App>) {
    type Action = fn(Arc<App>);
    let all: [(&str, Action); 3] = [
        ("CommandOrControl+Alt+D", |app| app.next_screen()),
        ("CommandOrControl+Alt+H", |app| {
            if app.pc().current().is_some() {
                app.go_home();
            }
        }),
        ("CommandOrControl+Alt+G", |app| app.guide_action("toggle")),
    ];
    for (keys, action) in all {
        let app2 = app.clone();
        let result = app.handle.global_shortcut().on_shortcut(keys, move |_, _, event| {
            if event.state == ShortcutState::Pressed {
                background(&app2, NOW, action);
            }
        });
        if let Err(e) = result {
            log(format!("[shortcuts] {keys}: {e}"));
        }
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|handle, _, _| {
            if let Some(app) = handle.try_state::<Arc<App>>() {
                background(&app, NOW, |app| app.bring_to_front());
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("media", |context, request, responder| {
            let app = context.app_handle().state::<Arc<App>>().inner().clone();
            let path = request.uri().path().to_string();
            tauri::async_runtime::spawn_blocking(move || responder.respond(serve_media(&app, &path)));
        })
        .invoke_handler(tauri::generate_handler![crate::commands::call])
        .setup(|tauri_app| {
            let app = build(tauri_app.handle());
            tauri_app.manage(app.clone());
            create_window(&app)?;
            shortcuts(&app);
            app.watch_displays();
            overlay::start(&app);
            #[cfg(windows)]
            crate::win::system::keep_awake();
            background(&app, NOW, |app| loop {
                std::thread::sleep(Duration::from_millis(500));
                app.data.lock().flush();
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Couchbox could not start")
        .run(|handle, event| {
            if let RunEvent::Exit = event {
                if let Some(app) = handle.try_state::<Arc<App>>() {
                    app.launcher().thaw();
                    app.data.lock().flush();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_addresses_survive_the_round_trip() {
        let file = "C:\\ROMs\\ps2\\Größe & Co #1 (50%).png";
        let url = media_url("local", file);
        assert!(!url.contains(['\\', '#', '&', ' ']));
        assert_eq!(decode(url.rsplit('/').next().unwrap()), file);
        assert_eq!(decode("100%"), "100%");
    }

    #[test]
    fn the_page_gets_the_same_game_fields_as_before() {
        let dir = tempfile::tempdir().unwrap();
        let mut data = Data::open(dir.path());
        data.meta.data.insert("steam-1091500".into(), json!({ "found": true, "title": "Cyberpunk 2077", "cover": "c.jpg", "hero": "h.jpg" }));
        data.config.data.0.insert("gameSettings".into(), json!({ "steam-1091500": { "borderless": true } }));
        data.profiles.current().data.favorites.push("steam-1091500".into());
        let g = Game { id: "steam-1091500".into(), system: "steam".into(), name: "cp".into(), pc: true, app_id: Some("1091500".into()), local_hero: Some("/x.jpg".into()), ..Default::default() };
        let v = data.game_view(&g);
        assert_eq!((&v["title"], &v["pc"], &v["launcherSkip"]), (&json!("Cyberpunk 2077"), &json!(true), &json!("--launcher-skip")));
        assert!(v["cover"].as_str().unwrap().ends_with("/cache/c.jpg") && v["hero"].as_str().unwrap().contains("/local/"));
        assert_eq!(v["settings"], json!({ "borderless": true, "favorite": true }));
        assert_eq!(v["playtime"], json!({ "seconds": 0, "lastPlayed": null, "sessions": 0 }));
    }
}

impl App {
    pub fn mods(&self, id: &str, action: &str) -> Result<Value> {
        let _busy = Busy::start(&self.launching).ok_or("Another launch or installation is in progress")?;
        let (game,config) = {
            let data=self.data.lock();
            (data.game(id).ok_or("Unknown game")?,data.config.data.clone())
        };
        let emulator=emulators::system(&game.system).ok_or("Unknown system")?.emulator;
        if action=="detect" {
            return crate::mods::detect(Path::new(&game.file),emulator).map(Value::String).ok_or("ID unavailable. Enter it from your emulator.".into());
        }
        if self.launcher().list().iter().any(|s| s.emulator==emulator) {
            return Err("Close this emulator before changing mods".into())
        }
        let exe=emulator_status(&config).into_iter().find(|e|e.id==emulator).and_then(|e|e.path).ok_or("Install the emulator first")?;
        #[cfg(windows)]
        if crate::win::process::is_running(Path::new(&exe).file_name().and_then(|s|s.to_str()).unwrap_or("")) {
            return Err("Exit the emulator before changing mods".into())
        }
        if action=="configure" && matches!(emulator,"eden"|"lichiibox"|"pcsx2"|"rpcs3"|"cemu") {
            if !Path::new(&exe).is_absolute() { return Err("Configure an absolute emulator path first".into()) }
            let mut child=std::process::Command::new(&exe)
                .current_dir(Path::new(&exe).parent().ok_or("Missing emulator folder")?)
                .spawn().map_err(crate::util::err)?;
            std::thread::spawn(move||{let _=child.wait();});
            self.minimize();
            return Ok(json!("Close the emulator before starting a game"));
        }
        let settings=config.game(id);
        crate::mods::manage(emulator,Path::new(&exe),id,settings["titleId"].as_str().unwrap_or(""),action)
    }
}
