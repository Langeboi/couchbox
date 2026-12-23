//! Watches a PC game's windows, puts them on the right screen, and lets a
//! controller act as the mouse while a launcher is showing. No hooks, and no
//! changes to game files.
use super::window::{self, is_minimized, monitor, monitor_info, rect};
use crate::pc_session::{Command, Event, Watch};
use crate::tracker::{pointer_speed, Stage, Tracker, Window};
use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};
use windows::core::PWSTR;
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::Graphics::Gdi::{MonitorFromPoint, HMONITOR, MONITOR_DEFAULTTONULL};
use windows::Win32::Media::Multimedia::{joyGetDevCapsW, joyGetPosEx, JOYCAPSW, JOYINFOEX};
use windows::Win32::System::Threading::{QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Input::XboxController::*;
use windows::Win32::UI::WindowsAndMessaging::*;

/// Full path of a process, or empty if Windows won't say.
fn image(pid: u32) -> String {
    let name = super::process::with(pid, PROCESS_QUERY_LIMITED_INFORMATION, |h| {
        let mut buffer = [0u16; 4096];
        let mut length = buffer.len() as u32;
        let ok = unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut length) }.is_ok();
        if ok { super::text(&buffer) } else { String::new() }
    });
    name.unwrap_or_default()
}

fn is_store_client(store: &str, exe: &str) -> bool {
    let names: &[&str] = match store {
        "steam" => &["steam.exe", "steamwebhelper.exe"],
        "epic" => &["epicgameslauncher.exe", "epicwebhelper.exe"],
        "ea" => &["eadesktop.exe", "ealauncher.exe", "origin.exe"],
        "rockstar" => &["launcher.exe", "launcherpatcher.exe", "socialclubhelper.exe"],
        _ => &[],
    };
    names.contains(&exe)
}

fn keyboard_path() -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    format!("{root}\\System32\\osk.exe")
}

/// True for the Windows on-screen keyboard.
fn is_keyboard(h: HWND) -> bool {
    image(window::pid(h)).eq_ignore_ascii_case(&keyboard_path())
}

fn handle(w: &Window) -> HWND {
    HWND(w.handle as *mut _)
}

/// Windows that belong to the game (by folder) or to its store.
fn snapshot(root: &str, store: &str) -> Vec<Window> {
    let focus = unsafe { GetForegroundWindow() };
    let mut paths: HashMap<u32, String> = HashMap::new();
    let mut out = Vec::new();
    for h in window::visible() {
        let Some(r) = rect(h) else { continue };
        let (width, height) = (r.right - r.left, r.bottom - r.top);
        let minimized = is_minimized(h);
        if !minimized && (width < 120 || height < 65) {
            continue;
        }
        let pid = window::pid(h);
        let path = paths.entry(pid).or_insert_with(|| image(pid).to_lowercase());
        let exe = path.rsplit('\\').next().unwrap_or_default().to_string();
        let client = is_store_client(store, &exe);
        if !client && !path.starts_with(root) {
            continue;
        }
        let mut buffer = [0u16; 512];
        unsafe { GetClassNameW(h, &mut buffer) };
        let dialog = super::text(&buffer) == "#32770";
        // Ignore an already-open store library behind the launch artwork.
        if client && (minimized || (h != focus && !dialog && !is_keyboard(focus))) {
            continue;
        }
        buffer = [0; 512];
        unsafe { GetWindowTextW(h, &mut buffer) };
        out.push(Window {
            handle: h.0 as isize,
            pid,
            width,
            height,
            exe,
            title: super::text(&buffer),
            full: window::covers_monitor(h),
            dialog,
            store: client,
            minimized,
            foreground: h == focus,
        });
    }
    out
}

/// The window still exists, belongs to the same program and can be seen.
fn valid(w: &Window) -> bool {
    let h = handle(w);
    unsafe { IsWindowVisible(h) }.as_bool() && !is_minimized(h) && window::pid(h) == w.pid
}

/// Moves a game's window to the chosen screen, and makes it borderless if asked.
fn place(w: &Window, target: Option<(i32, i32)>, borderless: bool) {
    let h = handle(w);
    let here = monitor(h);
    let chosen = target.map(|(x, y)| unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONULL) }).filter(|m| *m != HMONITOR::default());
    let there = chosen.unwrap_or(here);
    let (Some(m), Some(r)) = (monitor_info(there), rect(h)) else { return };
    unsafe {
        if borderless || (w.full && there != here) {
            let b = m.rcMonitor;
            let style = GetWindowLongW(h, GWL_STYLE);
            if borderless && !w.full && style != 0 {
                SetWindowLongW(h, GWL_STYLE, style & !(WS_OVERLAPPEDWINDOW.0 as i32));
            }
            let _ = SetWindowPos(h, None, b.left, b.top, b.right - b.left, b.bottom - b.top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        } else if there != here {
            let area = m.rcWork;
            let x = area.left.max((area.left + area.right - (r.right - r.left)) / 2);
            let y = area.top.max((area.top + area.bottom - (r.bottom - r.top)) / 2);
            let _ = SetWindowPos(h, None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }
}

const A: u16 = XINPUT_GAMEPAD_A.0;
const B: u16 = XINPUT_GAMEPAD_B.0;
const X: u16 = XINPUT_GAMEPAD_X.0;
const Y: u16 = XINPUT_GAMEPAD_Y.0;
const START: u16 = XINPUT_GAMEPAD_START.0;
const BACK: u16 = XINPUT_GAMEPAD_BACK.0;

const JOY_RETURNALL: u32 = 0xff;

#[derive(Default)]
struct PadState {
    buttons: u16,
    x: i32,
    y: i32,
    scroll: i32,
}

/// Reads the first controller: XInput, or a Sony pad through Windows' joystick driver.
#[derive(Default)]
struct PadReader {
    sony: Option<u32>,
    searched: Option<Instant>,
}

impl PadReader {
    fn read(&mut self) -> Option<PadState> {
        for slot in 0..4 {
            let mut s = XINPUT_STATE::default();
            if unsafe { XInputGetState(slot, &mut s) } == 0 {
                let g = s.Gamepad;
                return Some(PadState { buttons: g.wButtons.0, x: g.sThumbLX.into(), y: g.sThumbLY.into(), scroll: g.sThumbRY.into() });
            }
        }
        if self.sony.is_none() && self.searched.is_none_or(|t| t.elapsed() >= Duration::from_secs(2)) {
            self.searched = Some(Instant::now());
            self.sony = (0..16u32).find(|id| {
                let mut caps = JOYCAPSW::default();
                let found = unsafe { joyGetDevCapsW(*id as usize, &mut caps, size_of::<JOYCAPSW>() as u32) } == 0;
                found && { caps.wMid } == 0x054c
            });
        }
        let mut j = JOYINFOEX { dwSize: size_of::<JOYINFOEX>() as u32, dwFlags: JOY_RETURNALL, ..Default::default() };
        if unsafe { joyGetPosEx(self.sony?, &mut j) } != 0 {
            self.sony = None;
            return None;
        }
        // DualShock 4 and DualSense: the sticks are X/Y and Z/R.
        let map = [(2, A), (4, B), (8, Y), (1, X), (512, START)];
        let pressed = j.dwButtons;
        let buttons = map.iter().filter(|(bit, _)| pressed & bit != 0).fold(0, |all, (_, b)| all | b);
        let axis = |v: u32| v as i32 - 32768;
        Some(PadState { buttons, x: axis(j.dwXpos), y: -axis(j.dwYpos), scroll: -axis(j.dwRpos) })
    }
}

#[derive(Default)]
struct Mouse {
    pads: PadReader,
    /// Buttons held last time. None right after a window change, so buttons
    /// still held from before don't count as presses.
    held: Option<u16>,
    scrolled: Option<Instant>,
}

enum Action {
    None,
    Home,
    /// "This is the game."
    Playing,
}

impl Mouse {
    fn update(&mut self, current: Option<&Window>) -> Action {
        let focus = unsafe { GetForegroundWindow() };
        let Some(w) = current.filter(|w| valid(w) && (handle(w) == focus || is_keyboard(focus))) else {
            self.held = None;
            return Action::None;
        };
        let Some(pad) = self.pads.read() else {
            self.held = None;
            return Action::None;
        };
        let down = pad.buttons & !self.held.replace(pad.buttons).unwrap_or(u16::MAX);
        if down & START != 0 && pad.buttons & BACK == 0 {
            return Action::Home;
        }
        if down & X != 0 && handle(w) == focus {
            return Action::Playing;
        }
        if down & Y != 0 {
            let _ = super::system::open(&keyboard_path());
            return Action::None;
        }
        self.pointer(w, focus, &pad, down);
        Action::None
    }

    fn pointer(&mut self, w: &Window, focus: HWND, pad: &PadState, down: u16) {
        let mut p = POINT::default();
        unsafe {
            if GetCursorPos(&mut p).is_err() {
                return;
            }
            let (dx, dy) = (pointer_speed(pad.x), pointer_speed(pad.y));
            if dx != 0 || dy != 0 {
                let _ = SetCursorPos(p.x + dx, p.y - dy);
            }
            let clicked = down & (A | B) != 0;
            if (!clicked && pad.scroll.abs() < 14000) || GetCursorPos(&mut p).is_err() {
                return;
            }
            // Never click through to an unrelated window or the desktop.
            let hit = GetAncestor(WindowFromPoint(p), GA_ROOT);
            if (hit != handle(w) && !is_keyboard(hit)) || GetForegroundWindow() != focus || !valid(w) {
                return;
            }
            if clicked {
                let (press, release) = if down & A != 0 { (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP) } else { (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP) };
                mouse_event(press, 0, 0, 0, 0);
                mouse_event(release, 0, 0, 0, 0);
            } else if self.scrolled.is_none_or(|t| t.elapsed() >= Duration::from_millis(130)) {
                mouse_event(MOUSEEVENTF_WHEEL, 0, 0, if pad.scroll > 0 { 120 } else { -120 }, 0);
                self.scrolled = Some(Instant::now());
            }
        }
    }
}

/// Starts watching. It ends when the game does or when the sender is dropped.
pub fn start(watch: Watch, on_event: Box<dyn Fn(Event) + Send>) -> Sender<Command> {
    let (sender, commands) = channel();
    std::thread::spawn(move || {
        if run(watch, &commands, &on_event) {
            on_event(Event::Closed(Ok(())));
        }
    });
    sender
}

/// Returns true if the game ended, false if nobody is listening anymore.
fn run(watch: Watch, commands: &Receiver<Command>, emit: &dyn Fn(Event)) -> bool {
    let root = format!("{}\\", crate::util::normalize(&watch.folder, true).to_lowercase());
    let start = Instant::now();
    let mut tracker = Tracker::new(watch.show);
    let mut mouse_on = watch.mouse;
    let mut mouse = Mouse::default();
    let (mut paused, mut sent, mut next) = (false, Stage::Starting, 0i64);
    let mut placed: Option<Window> = None;
    let mut game = 0;
    let mut wait = Duration::ZERO;
    loop {
        let command = match commands.recv_timeout(wait) {
            Ok(c) => Some(c),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return false,
        };
        let now = start.elapsed().as_millis() as i64;
        match command {
            Some(Command::Pause) => paused = true,
            Some(Command::Resume) => paused = false,
            Some(Command::Assist) => {
                tracker.assist(now);
                mouse_on = true;
                next = 0;
            }
            Some(Command::Play) => {
                tracker.confirm(now);
                next = 0;
            }
            None => {}
        }
        if paused {
            mouse.held = None;
            // The game can still exit while the Guide is in front.
            if tracker.stage == Stage::Playing && now >= next {
                tracker.update(&snapshot(&root, &watch.store), now);
                next = now + 850;
            }
            if tracker.stage == Stage::End {
                return true;
            }
            wait = Duration::from_millis(80);
            continue;
        }
        if now >= next {
            tracker.update(&snapshot(&root, &watch.store), now);
            next = now + if tracker.stage == Stage::Playing { 850 } else { 240 };
        }
        if tracker.stage == Stage::End {
            return true;
        }
        let changed = sent != tracker.stage;
        let assist = tracker.stage == Stage::Launcher;
        if changed {
            sent = tracker.stage;
            mouse.held = None;
            emit(Event::Stage(sent));
        }
        if let Some(w) = tracker.current.as_ref().filter(|w| sent == Stage::Playing && w.pid != game) {
            game = w.pid;
            emit(Event::Game(game));
        }
        if let Some(w) = tracker.current.clone().filter(|w| (assist || sent == Stage::Playing) && valid(w) && (changed || !w.same(placed.as_ref()))) {
            mouse.held = None;
            if !w.store {
                place(&w, watch.target, !assist && watch.borderless);
                if changed {
                    std::thread::sleep(Duration::from_millis(100));
                }
                if valid(&w) {
                    window::bring_to_front(handle(&w));
                }
            }
            placed = Some(w);
        }
        if assist && mouse_on {
            match mouse.update(tracker.current.as_ref()) {
                Action::Home => {
                    emit(Event::Home);
                    return false;
                }
                Action::Playing => {
                    tracker.confirm(now);
                    next = 0;
                }
                Action::None => {}
            }
        }
        wait = Duration::from_millis(if assist && mouse_on { 16 } else { 90 });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::process::CommandExt;

    /// Follows a real program from its own folder: launcher window, then the game, then the end.
    #[test]
    fn a_real_program_is_tracked_from_launcher_to_exit() {
        let dir = tempfile::tempdir().unwrap();
        // A copy of Windows PowerShell stands in for a game in its own install folder.
        let shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
        let exe = dir.path().join("Game.exe");
        std::fs::copy(shell, &exe).unwrap();
        let form = |title: &str, full: bool, ms: u32| {
            format!(
                "$f = New-Object Windows.Forms.Form; $f.Text = '{title}'; $f.StartPosition = 'Manual'; $f.Size = '900,600'; {} \
                 $t = New-Object Windows.Forms.Timer; $t.Interval = {ms}; $t.Add_Tick({{ $t.Stop(); $f.Close() }}); $t.Start(); [void]$f.ShowDialog(); ",
                if full { "$f.FormBorderStyle = 'None'; $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds;" } else { "" }
            )
        };
        let script = format!("Add-Type -AssemblyName System.Windows.Forms; {}{}", form("Test Launcher", false, 2500), form("Test", true, 4000));
        let mut child = std::process::Command::new(&exe).args(["-NoProfile", "-STA", "-Command", &script]).creation_flags(0x0800_0000).spawn().unwrap();
        let (tx, rx) = channel();
        let watch = Watch { folder: dir.path().to_str().unwrap().into(), store: "steam".into(), target: None, show: false, mouse: true, borderless: false };
        let commands = start(watch, Box::new(move |e| { let _ = tx.send(e); }));
        let (mut stages, mut game) = (Vec::new(), 0);
        loop {
            match rx.recv_timeout(Duration::from_secs(60)).expect("the watcher reports back") {
                Event::Stage(s) => stages.push(s),
                Event::Game(pid) => game = pid,
                Event::Closed(r) => break r.unwrap(),
                Event::Home => panic!("no controller is connected"),
            }
        }
        drop(commands);
        let _ = child.wait();
        assert_eq!(stages.first(), Some(&Stage::Launcher), "{stages:?}");
        assert_eq!(stages.last(), Some(&Stage::Playing), "{stages:?}");
        assert_eq!(game, child.id());
    }

    #[test]
    fn dropping_the_sender_stops_the_watcher() {
        let (_tx, rx) = channel::<Command>();
        drop(_tx);
        let watch = Watch { folder: "C:\\nothing".into(), store: "steam".into(), target: None, show: false, mouse: true, borderless: false };
        assert!(!run(watch, &rx, &|_| {}));
    }
}
