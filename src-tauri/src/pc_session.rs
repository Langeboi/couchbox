//! Tracks one PC game. The store starts it and owns it; Couchbox only watches
//! its windows, and never closes the game or the store.
use crate::launcher::{Exit, Phase};
use crate::ports;
use crate::scanner::Game;
use crate::smart_launch::{launch_plan, Output};
use crate::tracker::Stage;
use crate::util::{now_ms, Result};
use parking_lot::{Mutex, ReentrantMutex};
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::Duration;

pub enum Event {
    Stage(Stage),
    /// The process that draws the game.
    Game(u32),
    /// Menu was pressed while the pad controlled the mouse.
    Home,
    /// The watcher stopped. An error means it could not do its work.
    Closed(Result<()>),
}

/// Sent to the watcher. It stops when the sender is dropped.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Command {
    Pause,
    Resume,
    /// Treat the current window as the launcher.
    Assist,
    /// Treat the current window as the game.
    Play,
}

pub struct Watch {
    pub folder: String,
    pub store: String,
    /// A point on the screen the game should use.
    pub target: Option<(i32, i32)>,
    pub show: bool,
    pub mouse: bool,
    pub borderless: bool,
}

pub type Watcher = Box<dyn Fn(Watch, Box<dyn Fn(Event) + Send>) -> Sender<Command> + Send + Sync>;

pub trait PcHost: Send + Sync {
    fn open(&self, game: &Game, url: &str) -> Result<()>;
    fn cover(&self, phase: Phase, game: &str);
    fn exited(&self, exit: Exit);
    fn home(&self);
    fn target(&self, output: Output) -> Option<(i32, i32)>;
}

struct Current {
    token: u64,
    game: Game,
    profile: String,
    stage: Stage,
    pid: Option<u32>,
    visible: bool,
    started_at: Option<i64>,
    commands: Option<Sender<Command>>,
    /// Bumped to cancel a pending reveal.
    reveal: u64,
}

pub struct PcSession {
    host: Arc<dyn PcHost>,
    watcher: Watcher,
    current: Mutex<Option<Current>>,
    /// Keeps window changes in the order they were decided.
    order: ReentrantMutex<()>,
    next: AtomicU64,
}

impl PcSession {
    pub fn new(host: Arc<dyn PcHost>, watcher: Watcher) -> Arc<Self> {
        Arc::new(Self { host, watcher, current: Mutex::new(None), order: ReentrantMutex::new(()), next: AtomicU64::new(1) })
    }

    /// (game id, stage) of the game being tracked.
    pub fn current(&self) -> Option<(String, Stage)> {
        self.current.lock().as_ref().map(|c| (c.game.id.clone(), c.stage))
    }

    /// The game's process, while it is being played.
    pub fn pid(&self) -> Option<u32> {
        self.current.lock().as_ref().filter(|c| c.stage == Stage::Playing).and_then(|c| c.pid)
    }

    fn with<R>(&self, token: u64, f: impl FnOnce(&mut Current) -> R) -> Option<R> {
        self.current.lock().as_mut().filter(|c| c.token == token).map(f)
    }

    pub fn launch(self: &Arc<Self>, game: &Game, profile: &str, settings: &Value) -> Result<()> {
        let plan = launch_plan(game, settings)?;
        let token = self.next.fetch_add(1, Ordering::Relaxed);
        {
            let mut current = self.current.lock();
            if current.is_some() {
                return Err("Already tracking a PC game.".into());
            }
            *current = Some(Current {
                token,
                game: game.clone(),
                profile: profile.into(),
                stage: Stage::Starting,
                pid: None,
                visible: false,
                started_at: None,
                commands: None,
                reveal: 0,
            });
        }
        self.host.cover(Phase::Starting, &game.id);
        if let Err(e) = self.host.open(game, &plan.url) {
            self.finish(token, Some(e));
            return Ok(());
        }
        if self.with(token, |_| ()).is_none() {
            return Ok(()); // Went Home while the store was opening.
        }
        let watch = Watch {
            folder: game.file.clone(),
            store: game.system.clone(),
            target: if plan.output == Output::Game { None } else { self.host.target(plan.output) },
            show: plan.show,
            mouse: plan.mouse,
            borderless: plan.borderless,
        };
        let me = self.clone();
        let commands = (self.watcher)(watch, Box::new(move |event| me.event(token, event)));
        self.with(token, |c| c.commands = Some(commands));
        self.reveal_after(token, Duration::from_millis(if plan.show { 1500 } else { 8000 }));
        Ok(())
    }

    /// Steps aside after a while in case a prompt is waiting that wasn't recognized.
    fn reveal_after(self: &Arc<Self>, token: u64, delay: Duration) {
        let Some(turn) = self.with(token, |c| {
            c.reveal += 1;
            c.reveal
        }) else {
            return;
        };
        let me = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(delay);
            let _order = me.order.lock();
            if me.with(token, |c| c.reveal) == Some(turn) {
                me.show(token, true);
            }
        });
    }

    fn event(self: &Arc<Self>, token: u64, event: Event) {
        let _order = self.order.lock();
        match event {
            Event::Home => {
                if self.finish(token, None) {
                    self.host.home();
                }
            }
            Event::Closed(Err(_)) => {
                self.finish(token, Some("Windows could not track this game. Check the launcher or try again.".into()));
            }
            Event::Closed(Ok(())) => {
                let Some((started, port)) = self.with(token, |c| (c.started_at.is_some(), c.game.system == ports::SYSTEM)) else { return };
                let hint = if port { "Start it once from Windows to see what it needs." } else { "Check the launcher and sign in." };
                self.finish(token, (!started).then(|| format!("No game window detected. {hint}")));
            }
            Event::Game(pid) => {
                self.with(token, |c| c.pid = Some(pid));
            }
            Event::Stage(stage) => {
                let changed = self.with(token, |c| {
                    if c.stage == stage || stage == Stage::Starting || stage == Stage::End {
                        return false;
                    }
                    if stage == Stage::Playing {
                        c.started_at.get_or_insert_with(now_ms);
                    } else if c.stage == Stage::Playing && stage == Stage::Launcher {
                        c.started_at = None;
                    }
                    c.stage = stage;
                    true
                });
                if changed != Some(true) {
                    return;
                }
                self.show(token, stage != Stage::Loading);
                if stage == Stage::Loading {
                    self.reveal_after(token, Duration::from_millis(8000));
                }
            }
        }
    }

    /// Shows the game, or covers it with the loading screen.
    fn show(&self, token: u64, visible: bool) {
        let game = self.with(token, |c| {
            if c.visible == visible {
                return None;
            }
            c.visible = visible;
            c.reveal += 1;
            Some(c.game.id.clone())
        });
        if let Some(Some(id)) = game {
            self.host.cover(if visible { Phase::Ready } else { Phase::Starting }, &id);
        }
    }

    pub fn command(&self, command: Command) {
        if let Some(commands) = self.current.lock().as_ref().and_then(|c| c.commands.as_ref()) {
            let _ = commands.send(command);
        }
    }

    /// Stops tracking and leaves the game open.
    pub fn stop(&self) {
        let token = self.current.lock().as_ref().map(|c| c.token);
        if let Some(token) = token {
            self.finish(token, None);
        }
    }

    fn finish(&self, token: u64, error: Option<String>) -> bool {
        let _order = self.order.lock();
        let ended = {
            let mut current = self.current.lock();
            if current.as_ref().is_some_and(|c| c.token == token) { current.take() } else { None }
        };
        let Some(c) = ended else { return false };
        let played_ms = c.started_at.map_or(0, |t| now_ms() - t);
        self.host.exited(Exit { game: c.game, profile: c.profile, played_ms, error });
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::mpsc::{channel, Receiver};

    type Callback = Box<dyn Fn(Event) + Send>;

    #[derive(Default)]
    struct Host {
        events: Mutex<Vec<String>>,
        played: Mutex<Vec<i64>>,
        fail: bool,
        slow: Mutex<Option<Receiver<()>>>,
        url: Mutex<String>,
    }
    impl PcHost for Host {
        fn open(&self, _: &Game, url: &str) -> Result<()> {
            *self.url.lock() = url.into();
            if let Some(wait) = self.slow.lock().take() {
                let _ = wait.recv();
            }
            if self.fail { Err("missing client".into()) } else { Ok(()) }
        }
        fn cover(&self, phase: Phase, _: &str) {
            self.events.lock().push(format!("{phase:?}"));
        }
        fn exited(&self, e: Exit) {
            self.played.lock().push(e.played_ms);
            self.events.lock().push(e.error.unwrap_or_else(|| "exit".into()));
        }
        fn home(&self) {
            self.events.lock().push("home".into());
        }
        fn target(&self, output: Output) -> Option<(i32, i32)> {
            assert_eq!(output, Output::Display(7));
            Some((-1920, 1080))
        }
    }

    struct Harness {
        pc: Arc<PcSession>,
        host: Arc<Host>,
        watch: Arc<Mutex<Option<(Watch, Callback, Receiver<Command>)>>>,
    }

    impl Harness {
        fn new(host: Host) -> Self {
            let (host, watch) = (Arc::new(host), Arc::new(Mutex::new(None)));
            let slot = watch.clone();
            let watcher: Watcher = Box::new(move |w, cb| {
                let (tx, rx) = channel();
                *slot.lock() = Some((w, cb, rx));
                tx
            });
            Self { pc: PcSession::new(host.clone(), watcher), host, watch }
        }
        fn launch(&self, settings: Value) {
            self.pc.launch(&game(), "profile", &settings).unwrap();
        }
        fn send(&self, event: Event) {
            (self.watch.lock().as_ref().unwrap().1)(event);
        }
        fn events(&self) -> Vec<String> {
            self.host.events.lock().clone()
        }
    }

    fn game() -> Game {
        Game { id: "steam-1".into(), system: "steam".into(), app_id: Some("1".into()), file: "C:\\Games\\Test".into(), ..Default::default() }
    }

    #[test]
    fn one_hand_off_one_return_and_no_duplicate_launches() {
        let h = Harness::new(Host::default());
        h.launch(json!({}));
        assert!(h.pc.launch(&game(), "profile", &json!({})).is_err());
        h.send(Event::Stage(Stage::Playing));
        h.send(Event::Closed(Ok(())));
        h.send(Event::Closed(Err("late".into())));
        assert_eq!(h.events(), ["Starting", "Ready", "exit"]);
        assert!(h.pc.current().is_none());
    }

    #[test]
    fn stages_restore_the_cover_and_launcher_time_does_not_count() {
        let h = Harness::new(Host::default());
        h.launch(json!({}));
        for stage in [Stage::Launcher, Stage::Launcher, Stage::Loading, Stage::Playing, Stage::Playing] {
            h.send(Event::Stage(stage));
        }
        assert_eq!(h.events(), ["Starting", "Ready", "Starting", "Ready"]);
        std::thread::sleep(Duration::from_millis(30));
        h.send(Event::Game(42));
        assert_eq!(h.pc.pid(), Some(42));
        h.send(Event::Stage(Stage::Launcher)); // corrected from the Guide
        assert_eq!(h.pc.pid(), None, "a launcher is not the game");
        h.send(Event::Home);
        h.send(Event::Stage(Stage::Playing));
        assert_eq!(h.events()[4..], ["exit", "home"]);
        assert_eq!(*h.host.played.lock(), [0]);
    }

    #[test]
    fn going_home_early_ends_the_watcher_and_ignores_late_news() {
        let h = Harness::new(Host::default());
        h.launch(json!({}));
        h.pc.command(Command::Pause);
        h.pc.stop();
        h.send(Event::Stage(Stage::Playing));
        assert_eq!(h.events(), ["Starting", "exit"]);
        let watch = h.watch.lock();
        let commands = &watch.as_ref().unwrap().2;
        assert_eq!(commands.recv(), Ok(Command::Pause));
        assert!(commands.recv().is_err(), "the sender is gone, so the watcher stops");
    }

    #[test]
    fn a_missing_store_or_window_brings_couchbox_back() {
        let h = Harness::new(Host { fail: true, ..Default::default() });
        h.launch(json!({}));
        assert_eq!(h.events(), ["Starting", "missing client"]);
        let h = Harness::new(Host::default());
        h.launch(json!({}));
        h.send(Event::Closed(Ok(())));
        assert!(h.events()[1].contains("No game window"));
    }

    #[test]
    fn a_slow_store_never_starts_a_watcher_after_going_home() {
        let (done, wait) = channel();
        let h = Harness::new(Host { slow: Mutex::new(Some(wait)), ..Default::default() });
        let pc = h.pc.clone();
        let starting = std::thread::spawn(move || pc.launch(&game(), "profile", &json!({})));
        while h.pc.current().is_none() || h.host.url.lock().is_empty() {
            std::thread::sleep(Duration::from_millis(5));
        }
        h.pc.stop();
        done.send(()).unwrap();
        starting.join().unwrap().unwrap();
        assert!(h.watch.lock().is_none());
        assert_eq!(h.events(), ["Starting", "exit"]);
    }

    #[test]
    fn the_watcher_gets_the_per_game_choices() {
        let h = Harness::new(Host::default());
        h.launch(json!({ "launcherMode": "show", "launcherMouse": false, "pcDisplay": 7, "borderless": true, "steamArgs": "-width 2560" }));
        let watch = h.watch.lock();
        let w = &watch.as_ref().unwrap().0;
        assert_eq!((w.show, w.mouse, w.borderless, w.target, w.store.as_str()), (true, false, true, Some((-1920, 1080)), "steam"));
        assert_eq!(*h.host.url.lock(), "steam://run/1//-width%202560/");
    }

    #[test]
    fn an_unrecognized_prompt_is_revealed() {
        let h = Harness::new(Host::default());
        h.launch(json!({ "launcherMode": "show" }));
        std::thread::sleep(Duration::from_millis(1800));
        assert_eq!(h.events(), ["Starting", "Ready"]);
    }
}
