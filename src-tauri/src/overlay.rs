//! The performance overlay: a small see-through window of its own above the game.
//! Nothing is loaded into the game, and clicks pass through to it.
use crate::app::App;
use crate::store::Config;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::Arc;

/// Distance to the screen edge as a share of the screen width. Many TVs crop the edges.
const MARGIN: f64 = 2.4 / 120.0;

pub fn is_on(config: &Config) -> bool {
    config.text(&["overlay", "style"]).is_some_and(|s| s != "off")
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Where an overlay of this size goes on a screen.
pub fn place(screen: Area, size: (i32, i32), position: &str) -> Area {
    let margin = (screen.width as f64 * MARGIN).round() as i32;
    let (width, height) = (size.0.min(screen.width), size.1.min(screen.height));
    let x = if position.ends_with("Right") { screen.x + screen.width - width - margin } else { screen.x + margin };
    let y = if position.starts_with("bottom") { screen.y + screen.height - height - margin } else { screen.y + margin };
    Area { x: x.max(screen.x), y: y.max(screen.y), width, height }
}

/// What the overlay's page and the background thread share.
#[derive(Default)]
pub struct Overlay {
    /// Measured by the page, in physical pixels. None until it has drawn once.
    size: Mutex<Option<(i32, i32)>>,
    /// Width of the game's screen, which sets the text size.
    screen: Mutex<i32>,
    reading: Mutex<Value>,
    /// The permission was granted, but only counts after the next sign-in.
    granted: AtomicBool,
}

impl Overlay {
    pub fn set_size(&self, width: &Value, height: &Value) {
        let pixels = |v: &Value| v.as_f64().map(|n| n.ceil() as i32).filter(|n| (1..=8192).contains(n));
        if let (Some(w), Some(h)) = (pixels(width), pixels(height)) {
            *self.size.lock() = Some((w, h));
        }
    }

    /// Everything the overlay's page needs to draw.
    pub fn view(&self, app: &App) -> Value {
        let settings = app.data.lock().config.data.at(&["overlay"]).clone();
        json!({ "settings": settings, "screen": *self.screen.lock(), "reading": *self.reading.lock() })
    }

    /// Asks Windows for permission to read frame timing. True if the user agreed.
    pub fn allow(&self) -> crate::util::Result<bool> {
        #[cfg(windows)]
        if couchbox_perf::request_frame_timing().map_err(crate::util::err)? {
            self.granted.store(true, SeqCst);
        }
        Ok(self.granted.load(SeqCst))
    }
}

#[cfg(windows)]
pub use live::start;
#[cfg(not(windows))]
pub fn start(_app: &Arc<App>) {}

#[cfg(windows)]
mod live {
    use super::*;
    use crate::app::{background, WEBVIEW_ARGS};
    use crate::util::log;
    use crate::win::{process, window};
    use couchbox_perf::{FrameStats, FrameTiming, Monitor};
    use std::time::{Duration, Instant};
    use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};
    use windows::Win32::Foundation::HWND;

    const EVERY: Duration = Duration::from_millis(500);

    pub fn start(app: &Arc<App>) {
        background(app, Duration::ZERO, |app| {
            let mut live = Live::default();
            loop {
                std::thread::sleep(EVERY);
                live.update(&app);
            }
        });
    }

    /// Shared by the TV overlay and paired dashboard while either is in use.
    #[derive(Default)]
    struct Live {
        monitor: Option<Monitor>,
        window: Option<WebviewWindow>,
        /// The emulator's processes, looked up again every few seconds.
        tree: Option<(u32, Instant, Vec<u32>)>,
        frames: Option<FrameStats>,
    }

    impl Live {
        fn update(&mut self, app: &Arc<App>) {
            let on = is_on(&app.data.lock().config.data);
            let guide = app.guide_open();
            let dashboard = crate::companion::watching();
            let game = if on || dashboard { self.game(app) } else { Vec::new() };
            if !dashboard && (!on || (game.is_empty() && !guide)) {
                return self.stop(app);
            }
            let monitor = self.monitor.get_or_insert_with(|| {
                let monitor = Monitor::start();
                log(format!("[overlay] frame timing: {:?}", monitor.frame_timing()));
                monitor
            });
            monitor.set_game(&game);
            let mut reading = monitor.sample();
            // The Guide freezes emulators. Keep showing how the game ran before that.
            if guide {
                reading.frames = reading.frames.or(self.frames.clone());
            }
            self.frames = reading.frames.clone();
            let mut value = json!(reading);
            value["timing"] = match monitor.frame_timing() {
                FrameTiming::Ready => "ready",
                FrameTiming::NeedsPermission if app.overlay.granted.load(SeqCst) => "signOut",
                FrameTiming::NeedsPermission => "needsPermission",
                FrameTiming::Failed(_) => "failed",
            }
            .into();
            *app.overlay.reading.lock() = value;

            if !on || (game.is_empty() && !guide) {
                self.hide();
                return;
            }
            let front = window::foreground();
            // The Guide draws its own copy, so the window is only for the game itself.
            let shown = !app.on_screen() && front.is_some_and(|h| game.contains(&window::pid(h)));
            match front.filter(|_| shown) {
                Some(h) => self.show(app, h),
                None => self.hide(),
            }
            app.send("overlay", app.overlay.view(app));
        }

        /// Processes of the game being played.
        fn game(&mut self, app: &App) -> Vec<u32> {
            if let Some(pid) = app.pc().pid() {
                return vec![pid];
            }
            let Some(root) = app.launcher().active_pid() else { return Vec::new() };
            match &self.tree {
                Some((r, at, pids)) if *r == root && at.elapsed() < Duration::from_secs(3) => pids.clone(),
                _ => {
                    let pids = process::tree(root);
                    self.tree = Some((root, Instant::now(), pids.clone()));
                    pids
                }
            }
        }

        fn show(&mut self, app: &Arc<App>, game: HWND) {
            let Some(screen) = window::monitor_info(window::monitor(game)).map(|m| m.rcMonitor) else { return };
            let screen = Area { x: screen.left, y: screen.top, width: screen.right - screen.left, height: screen.bottom - screen.top };
            *app.overlay.screen.lock() = screen.width;
            if self.window.is_none() {
                match create(app) {
                    Ok(w) => self.window = Some(w),
                    Err(e) => return log(format!("[overlay] {e}")),
                }
            }
            let Some(size) = *app.overlay.size.lock() else { return };
            let position = app.data.lock().config.data.text(&["overlay", "position"]).unwrap_or("topLeft").to_string();
            if let Some(h) = self.handle() {
                window::float(h, place(screen, size, &position));
            }
        }

        fn hide(&self) {
            if let Some(h) = self.handle() {
                window::hide(h);
            }
        }

        fn handle(&self) -> Option<HWND> {
            self.window.as_ref()?.hwnd().ok().map(|h| HWND(h.0))
        }

        fn stop(&mut self, app: &App) {
            if self.monitor.is_none() {
                return;
            }
            self.hide();
            if let Some(w) = self.window.take() {
                let _ = w.destroy();
            }
            *self = Self::default();
            *app.overlay.size.lock() = None;
            *app.overlay.reading.lock() = Value::Null;
        }
    }

    fn create(app: &Arc<App>) -> tauri::Result<WebviewWindow> {
        let window = WebviewWindowBuilder::new(app.handle(), "overlay", WebviewUrl::App("index.html?overlay".into()))
            .title("Couchbox overlay")
            .inner_size(800.0, 600.0)
            .decorations(false)
            .shadow(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .focusable(false)
            .focused(false)
            .visible(false)
            .additional_browser_args(WEBVIEW_ARGS)
            .build()?;
        window.set_ignore_cursor_events(true)?;
        Ok(window)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TV: Area = Area { x: -3840, y: 100, width: 3840, height: 2160 };

    #[test]
    fn every_corner_keeps_its_distance_from_the_edge() {
        let at = |p| { let a = place(TV, (400, 100), p); (a.x, a.y) };
        assert_eq!(at("topLeft"), (-3763, 177));
        assert_eq!(at("topRight"), (-477, 177));
        assert_eq!(at("bottomLeft"), (-3763, 2083));
        assert_eq!(at("bottomRight"), (-477, 2083));
    }

    #[test]
    fn an_oversized_overlay_stays_on_its_screen() {
        assert_eq!(place(TV, (9000, 9000), "bottomRight"), TV);
    }

    #[test]
    fn off_until_a_style_is_chosen() {
        let mut c = Config::default();
        assert!(!is_on(&c));
        c.0.insert("overlay".into(), json!({ "style": "bar" }));
        assert!(is_on(&c));
    }
}
