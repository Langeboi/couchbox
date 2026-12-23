//! Xbox-style controllers: battery, the Guide button and the Back + Start shortcut,
//! also while a game is in front.
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::core::{s, w, PCSTR};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::UI::Input::XboxController::*;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Pad {
    pub slot: u32,
    pub connected: bool,
    pub battery: &'static str,
    pub level: &'static str,
}

pub enum Event {
    Pads(Vec<Pad>),
    Guide,
    /// Back + Start was held.
    Combo,
}

type GetState = unsafe extern "system" fn(u32, *mut XINPUT_STATE) -> u32;
type GetBattery = unsafe extern "system" fn(u32, u8, *mut XINPUT_BATTERY_INFORMATION) -> u32;

const GUIDE: u16 = 0x0400;
const COMBO: u16 = XINPUT_GAMEPAD_BACK.0 | XINPUT_GAMEPAD_START.0;

struct Library {
    state: GetState,
    battery: Option<GetBattery>,
}

fn load() -> Option<Library> {
    unsafe {
        let dll = LoadLibraryW(w!("xinput1_4.dll")).ok()?;
        // Ordinal 100 is XInputGetStateEx, which also reports the Guide button.
        let state = GetProcAddress(dll, PCSTR(100 as *const u8)).or_else(|| GetProcAddress(dll, s!("XInputGetState")))?;
        let battery = GetProcAddress(dll, s!("XInputGetBatteryInformation"));
        type Raw = unsafe extern "system" fn() -> isize;
        Some(Library { state: std::mem::transmute::<Raw, GetState>(state), battery: battery.map(|b| std::mem::transmute::<Raw, GetBattery>(b)) })
    }
}

fn battery(lib: &Library, slot: u32) -> (&'static str, &'static str) {
    let mut info = XINPUT_BATTERY_INFORMATION::default();
    if !lib.battery.is_some_and(|get| unsafe { get(slot, BATTERY_DEVTYPE_GAMEPAD.0, &mut info) } == 0) {
        return ("unknown", "unknown");
    }
    let kind = match info.BatteryType {
        BATTERY_TYPE_DISCONNECTED => "disconnected",
        BATTERY_TYPE_WIRED => "wired",
        BATTERY_TYPE_ALKALINE => "alkaline",
        BATTERY_TYPE_NIMH => "nimh",
        _ => "unknown",
    };
    let level = match info.BatteryLevel {
        _ if kind != "alkaline" && kind != "nimh" => "unknown",
        BATTERY_LEVEL_EMPTY => "empty",
        BATTERY_LEVEL_LOW => "low",
        BATTERY_LEVEL_MEDIUM => "medium",
        BATTERY_LEVEL_FULL => "full",
        _ => "unknown",
    };
    (kind, level)
}

/// Watches the buttons of one pad.
#[derive(Default)]
struct Buttons {
    combo_since: Option<Instant>,
    combo_sent: bool,
    guide: bool,
}

impl Buttons {
    fn update(&mut self, buttons: u16, now: Instant, hold: Duration) -> Option<Event> {
        let guide = buttons & GUIDE != 0;
        let pressed = guide && !std::mem::replace(&mut self.guide, guide);
        if buttons & COMBO != COMBO {
            self.combo_since = None;
            self.combo_sent = false;
        } else if !self.combo_sent && now.duration_since(*self.combo_since.get_or_insert(now)) >= hold {
            self.combo_sent = true;
            return Some(Event::Combo);
        }
        pressed.then_some(Event::Guide)
    }
}

/// Polls until Couchbox quits. False if XInput isn't available.
pub fn start(hold_ms: Arc<AtomicU64>, on_event: impl Fn(Event) + Send + 'static) -> bool {
    let Some(lib) = load() else { return false };
    std::thread::spawn(move || {
        let mut pads: Vec<Pad> = (0..4).map(|slot| Pad { slot, connected: false, battery: "unknown", level: "unknown" }).collect();
        let mut buttons: [Buttons; 4] = Default::default();
        let mut sent = Vec::new();
        let mut checked: Option<Instant> = None;
        loop {
            let now = Instant::now();
            // Asking about an empty slot is slow, so those are only checked now and then.
            let full_check = checked.is_none_or(|t| now.duration_since(t) >= Duration::from_secs(2));
            if full_check {
                checked = Some(now);
            }
            let hold = Duration::from_millis(hold_ms.load(Ordering::Relaxed));
            for (pad, buttons) in pads.iter_mut().zip(&mut buttons) {
                if !pad.connected && !full_check {
                    continue;
                }
                let mut state = XINPUT_STATE::default();
                pad.connected = unsafe { (lib.state)(pad.slot, &mut state) } == 0;
                if !pad.connected {
                    *buttons = Buttons::default();
                    (pad.battery, pad.level) = ("unknown", "unknown");
                    continue;
                }
                if full_check {
                    (pad.battery, pad.level) = battery(&lib, pad.slot);
                }
                if let Some(event) = buttons.update(state.Gamepad.wButtons.0, now, hold) {
                    on_event(event);
                }
            }
            if sent != pads {
                sent = pads.clone();
                on_event(Event::Pads(pads.clone()));
            }
            let idle = !pads.iter().any(|p| p.connected);
            std::thread::sleep(Duration::from_millis(if idle { 500 } else { 40 }));
        }
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xinput_is_available() {
        assert!(load().is_some_and(|l| l.battery.is_some()));
    }

    #[test]
    fn the_shortcut_needs_a_hold_and_fires_once() {
        let (mut b, t, hold) = (Buttons::default(), Instant::now(), Duration::from_millis(1500));
        let at = |ms| t + Duration::from_millis(ms);
        assert!(b.update(COMBO, at(0), hold).is_none());
        assert!(b.update(COMBO, at(1400), hold).is_none());
        assert!(matches!(b.update(COMBO, at(1500), hold), Some(Event::Combo)));
        assert!(b.update(COMBO, at(4000), hold).is_none());
        assert!(b.update(COMBO & !0x10, at(4100), hold).is_none());
        assert!(b.update(COMBO, at(4200), hold).is_none());
        assert!(matches!(b.update(GUIDE, at(5000), hold), Some(Event::Guide)));
        assert!(b.update(GUIDE, at(5100), hold).is_none());
    }
}
