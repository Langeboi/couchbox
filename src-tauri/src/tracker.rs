//! Tells a PC game's launcher, splash screens and actual game apart by looking
//! at its windows. No Windows calls in here: time is milliseconds since launch.
use regex::Regex;
use std::sync::LazyLock;

#[derive(Clone, Debug, Default)]
pub struct Window {
    pub handle: isize,
    pub pid: u32,
    pub width: i32,
    pub height: i32,
    /// Lowercase file name of the program.
    pub exe: String,
    pub title: String,
    /// Covers its whole monitor.
    pub full: bool,
    /// A standard Windows dialog.
    pub dialog: bool,
    /// Belongs to the store client, not to the game.
    pub store: bool,
    pub minimized: bool,
    pub foreground: bool,
}

impl Window {
    pub fn same(&self, other: Option<&Window>) -> bool {
        other.is_some_and(|w| w.handle == self.handle && w.pid == self.pid)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Stage {
    Starting,
    Launcher,
    Loading,
    Playing,
    End,
}

#[derive(PartialEq)]
enum Kind {
    Store,
    Hidden,
    Launcher,
    Splash,
    Game,
    Small,
    Window,
}

fn kind(w: &Window) -> Kind {
    static SETUP: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)launcher|configurator|configuration|\b(settings|options|setup|updater|login|sign in|install|patcher)\b").unwrap()
    });
    static SETUP_EXE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)(config|setup|options|settings)\.exe$").unwrap());
    static SPLASH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)splash|bootstrap|easyanticheat|crashreport|crashpad|crashhandler").unwrap());
    let name = format!("{} {}", w.exe, w.title);
    match () {
        _ if w.store => Kind::Store,
        _ if w.minimized => Kind::Hidden,
        _ if w.dialog => Kind::Launcher,
        _ if SPLASH.is_match(&name) => Kind::Splash,
        _ if SETUP.is_match(&name) || SETUP_EXE.is_match(&w.exe) => Kind::Launcher,
        _ if w.full => Kind::Game,
        _ if w.width < 640 || w.height < 360 => Kind::Small,
        _ => Kind::Window,
    }
}

pub struct Tracker {
    show: bool,
    first: Option<Window>,
    candidate: Option<Window>,
    playing: Option<Window>,
    manual: Option<Window>,
    retired: Option<Window>,
    stable_since: i64,
    last_prompt: Option<i64>,
    last_store: Option<i64>,
    last_game: i64,
    pub stage: Stage,
    pub current: Option<Window>,
}

impl Tracker {
    /// With `show`, the first windowed screen counts as the launcher.
    pub fn new(show: bool) -> Self {
        Self {
            show,
            first: None,
            candidate: None,
            playing: None,
            manual: None,
            retired: None,
            stable_since: 0,
            last_prompt: None,
            last_store: None,
            last_game: 0,
            stage: Stage::Starting,
            current: None,
        }
    }

    /// "This is still the launcher." Applies only to this window, never its successors.
    pub fn assist(&mut self, now: i64) {
        if self.stage != Stage::Playing || self.playing.is_none() {
            return;
        }
        self.manual = self.playing.take();
        self.candidate = None;
        self.last_prompt = Some(now);
        self.stage = Stage::Launcher;
    }

    /// "This is the game."
    pub fn confirm(&mut self, now: i64) {
        if self.stage == Stage::Launcher && self.current.as_ref().is_some_and(|w| !w.store) {
            self.manual = None;
            self.playing = self.current.clone();
            self.last_game = now;
            self.stage = Stage::Playing;
        }
    }

    pub fn update(&mut self, windows: &[Window], now: i64) {
        let (mut prompt, mut best, mut store, mut existing): (Option<&Window>, Option<&Window>, Option<&Window>, Option<&Window>) =
            (None, None, None, None);
        let mut score = 0;
        for w in windows {
            // Keep tracking an established game through Alt+Tab or a title change.
            if w.same(self.playing.as_ref()) {
                existing = Some(w);
                continue;
            }
            if w.same(self.retired.as_ref()) {
                continue;
            }
            let kind = kind(w);
            match kind {
                Kind::Store => {
                    if w.foreground || store.is_none() {
                        store = Some(w);
                    }
                    continue;
                }
                Kind::Hidden | Kind::Splash => continue,
                _ => {}
            }
            let first = self.first.get_or_insert_with(|| w.clone());
            if w.same(self.manual.as_ref()) || kind == Kind::Launcher || (self.show && w.same(Some(first)) && !w.full) {
                if prompt.is_none() || w.foreground {
                    prompt = Some(w);
                }
                continue;
            }
            let rank = match kind {
                Kind::Game => 3,
                Kind::Window => 2,
                _ => 1,
            };
            if rank > score {
                best = Some(w);
                score = rank;
            }
        }
        if let Some(w) = existing {
            self.last_game = now;
            self.current = Some(w.clone());
            // A windowed bootstrapper can stay open after the real game starts.
            if w.full || !best.is_some_and(|b| b.full) {
                self.candidate = None;
                return;
            }
        }
        if let Some(b) = best {
            if !b.same(self.candidate.as_ref()) || self.candidate.as_ref().is_some_and(|c| c.full != b.full) {
                self.stable_since = now;
            }
            self.candidate = Some(b.clone());
            let age = now - self.stable_since;
            // A small, persistent window might be a setup panel. Allow manual
            // confirmation instead of counting the time spent looking at it.
            if score == 1 {
                if age >= 2500 && prompt.is_none() {
                    prompt = Some(b);
                }
            } else if age >= if b.full { 400 } else { 2200 } && !prompt.is_some_and(|p| p.foreground && p.dialog) {
                if let Some(w) = existing {
                    self.retired = Some(w.clone());
                }
                self.playing = Some(b.clone());
                self.current = Some(b.clone());
                self.stage = Stage::Playing;
                self.last_game = now;
                return;
            }
        } else {
            self.candidate = None;
        }
        if self.playing.is_some() {
            // A launcher left running in the background must not keep a session alive.
            if now - self.last_game >= 6000 {
                self.stage = Stage::End;
            }
            return;
        }
        if prompt.is_some() {
            self.last_prompt = Some(now);
        }
        if store.is_some_and(|s| s.foreground) && now < 300_000 {
            self.last_store = Some(now);
        }
        self.current = prompt.or(store).cloned();
        if self.current.is_some() {
            self.stage = Stage::Launcher;
        } else if self.stage == Stage::Launcher {
            self.stage = Stage::Loading;
        }
        // Give a launcher time to pass control to a completely different process.
        let given_up = match self.last_prompt {
            Some(t) => now - t.max(self.last_store.unwrap_or(t)) >= 45_000,
            None => now >= 90_000 && self.last_store.is_none_or(|t| now - t >= 45_000),
        };
        if given_up {
            self.stage = Stage::End;
        }
    }
}

/// Pointer speed for a stick position, with a dead zone.
pub fn pointer_speed(value: i32) -> i32 {
    let amount = (value.abs() - 7000).max(0) as f64 / 25768.0;
    if amount == 0.0 { 0 } else { value.signum() * (1 + (amount * amount * 31.0) as i32) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Stage::*;

    fn window(id: u32, exe: &str) -> Window {
        Window { handle: id as isize, pid: id, exe: exe.into(), width: 1280, height: 720, ..Default::default() }
    }
    fn game() -> Window {
        Window { full: true, ..window(30, "Game.exe") }
    }
    fn windowed() -> Window {
        window(40, "Client.exe")
    }

    #[track_caller]
    fn at(t: &mut Tracker, time: i64, expected: Stage, windows: &[&Window]) {
        t.update(&windows.iter().map(|w| (*w).clone()).collect::<Vec<_>>(), time);
        assert_eq!(t.stage, expected, "at {time} ms");
    }

    #[test]
    fn launcher_then_loading_then_game_then_end() {
        let (setup, splash, mut game) = (window(10, "RedLauncher.exe"), window(20, "Splash.exe"), game());
        let t = &mut Tracker::new(false);
        at(t, 0, Starting, &[&splash]);
        at(t, 500, Launcher, &[&setup]);
        at(t, 130000, Launcher, &[&setup]);
        at(t, 131000, Loading, &[]);
        at(t, 156000, Loading, &[&splash]);
        at(t, 161000, Loading, &[&game]);
        at(t, 161500, Playing, &[&game]);
        game.minimized = true;
        at(t, 181500, Playing, &[&game]);
        at(t, 187000, Playing, &[&setup]);
        at(t, 187600, End, &[&setup]);
    }

    #[test]
    fn a_window_that_stays_is_the_game_unless_the_launcher_was_asked_for() {
        let t = &mut Tracker::new(false);
        at(t, 0, Starting, &[&windowed()]);
        at(t, 2500, Playing, &[&windowed()]);
        let t = &mut Tracker::new(true);
        at(t, 0, Launcher, &[&windowed()]);
        at(t, 4000, Launcher, &[&windowed()]);
        t.confirm(4010);
        at(t, 4200, Playing, &[&windowed()]);
    }

    #[test]
    fn gives_up_when_nothing_takes_over() {
        let dialog = Window { dialog: true, ..window(50, "Options.exe") };
        let t = &mut Tracker::new(false);
        at(t, 100, Launcher, &[&dialog]);
        at(t, 200, Loading, &[]);
        at(t, 45200, End, &[]);
        at(&mut Tracker::new(false), 90001, End, &[]);
    }

    #[test]
    fn store_windows_are_prompts_and_never_the_game() {
        let store = Window { store: true, foreground: true, ..window(60, "Steam.exe") };
        let t = &mut Tracker::new(false);
        at(t, 200, Launcher, &[&store]);
        t.confirm(500);
        at(t, 98000, Launcher, &[&store]);
        at(t, 99000, Launcher, &[&store, &game()]);
        at(t, 100000, Playing, &[&store, &game()]);
        at(t, 107000, End, &[&store]);
    }

    #[test]
    fn manual_correction_and_hand_off() {
        let t = &mut Tracker::new(false);
        at(t, 0, Starting, &[&windowed()]);
        at(t, 3000, Playing, &[&windowed()]);
        t.assist(3200);
        at(t, 3500, Launcher, &[&windowed()]);
        at(t, 8200, Launcher, &[&windowed()]);
        at(t, 8400, Loading, &[]);
        at(t, 40500, Loading, &[&game()]);
        at(t, 41000, Playing, &[&game()]);
    }

    #[test]
    fn full_screen_game_replaces_its_windowed_bootstrapper() {
        let t = &mut Tracker::new(false);
        at(t, 0, Starting, &[&windowed()]);
        at(t, 3000, Playing, &[&windowed()]);
        at(t, 4000, Playing, &[&windowed(), &game()]);
        at(t, 4600, Playing, &[&windowed(), &game()]);
        assert_eq!(t.current.as_ref().unwrap().pid, 30);
        at(t, 5000, Playing, &[&windowed()]);
        at(t, 8200, Playing, &[&windowed()]);
        at(t, 10800, End, &[&windowed()]);
    }

    #[test]
    fn a_game_that_switches_to_another_program_is_one_session() {
        // Everything or Nothing: the new program opens its window before the old one leaves.
        let foot = Window { full: true, ..window(70, "eon.exe") };
        let car = Window { full: true, ..window(71, "eondriving.exe") };
        let t = &mut Tracker::new(false);
        at(t, 0, Starting, &[&foot]);
        at(t, 500, Playing, &[&foot]);
        at(t, 600_000, Playing, &[&foot, &car]);
        at(t, 600_850, Playing, &[&car]);
        at(t, 601_700, Playing, &[&car]);
        assert_eq!(t.current.as_ref().unwrap().pid, 71);
        // And back, this time with a gap while it loads.
        at(t, 900_000, Playing, &[&car]);
        at(t, 904_000, Playing, &[]);
        at(t, 904_850, Playing, &[&foot]);
        at(t, 905_700, Playing, &[&foot]);
        at(t, 912_000, End, &[]);
    }

    #[test]
    fn the_pointer_has_a_dead_zone_and_a_direction() {
        assert_eq!(pointer_speed(6000), 0);
        assert!(pointer_speed(-32768) < 0 && pointer_speed(32767) > 0);
    }
}
