//! Which screen Couchbox and its games use. All positions are physical pixels.
use serde::Serialize;
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Mode {
    pub width: u32,
    pub height: u32,
    pub hz: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Display {
    /// Stays the same for a screen across restarts and reconnects.
    pub id: i64,
    pub name: String,
    /// Windows' name for the output, such as \\.\DISPLAY1. Changes over time.
    pub device: String,
    pub primary: bool,
    pub x: i32,
    pub y: i32,
    pub mode: Mode,
}

#[cfg(windows)]
pub use crate::win::display::{all, modes, reset_mode, set_mode};

#[cfg(not(windows))]
mod fallback {
    use super::*;

    pub fn all() -> Vec<Display> {
        let mode = Mode { width: 1920, height: 1080, hz: 60 };
        vec![Display { id: 1, name: "Display 1".into(), device: String::new(), primary: true, x: 0, y: 0, mode }]
    }
    pub fn modes(_device: &str) -> Vec<Mode> {
        vec![Mode { width: 3840, height: 2160, hz: 60 }, Mode { width: 2560, height: 1440, hz: 60 }]
    }
    pub fn set_mode(_device: &str, _mode: Mode) -> bool {
        false
    }
    pub fn reset_mode(_device: &str) {}
}
#[cfg(not(windows))]
pub use fallback::*;

/// The saved screen, or the primary one while it is unplugged.
pub fn selected(displays: &[Display], id: Option<i64>) -> Option<&Display> {
    let saved = displays.iter().find(|d| Some(d.id) == id);
    saved.or_else(|| displays.iter().find(|d| d.primary)).or(displays.first())
}

pub fn state(displays: &[Display], id: Option<i64>) -> Value {
    let list: Vec<Value> = displays
        .iter()
        .map(|d| json!({ "id": d.id, "name": d.name, "primary": d.primary, "width": d.mode.width, "height": d.mode.height, "hz": d.mode.hz }))
        .collect();
    json!({ "activeDisplay": selected(displays, id).map(|d| d.id), "displays": list })
}

/// The temporary mode a game asks for on this screen. None keeps the desktop mode.
pub fn mode_for(settings: &Value, display: &Display) -> Option<Mode> {
    let value = match settings["displayModes"].get(display.id.to_string()) {
        Some(v) => v,
        // Before 0.5 there was one override, always for the primary display.
        None if display.primary => &settings["displayMode"],
        None => return None,
    };
    let number = |key: &str| value[key].as_f64().map(|n| n.round() as u32).filter(|n| *n > 0);
    Some(Mode { width: number("width")?, height: number("height")?, hz: number("hz")? })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screens() -> Vec<Display> {
        let screen = |id, name: &str, primary, x, width, height, hz| Display { id, name: name.into(), device: String::new(), primary, x, y: 0, mode: Mode { width, height, hz } };
        vec![screen(21, "Monitor", true, 0, 2560, 1440, 144), screen(12, "TV", false, -3840, 3840, 2160, 60)]
    }

    #[test]
    fn the_saved_tv_is_used_and_the_primary_screen_stands_in() {
        let s = screens();
        assert_eq!(selected(&s, None).unwrap().id, 21);
        assert_eq!(selected(&s, Some(12)).unwrap().id, 12);
        assert_eq!(selected(&s[..1], Some(12)).unwrap().id, 21);
        let v = state(&s, Some(12));
        assert_eq!(v["activeDisplay"], 12);
        assert_eq!(v["displays"][1], json!({ "id": 12, "name": "TV", "primary": false, "width": 3840, "height": 2160, "hz": 60 }));
    }

    #[test]
    fn each_screen_keeps_its_own_override_and_old_ones_mean_the_primary_screen() {
        let s = screens();
        let (monitor, tv) = (&s[0], &s[1]);
        let old = json!({ "displayMode": { "width": 1920, "height": 1080, "hz": 60 } });
        assert_eq!(mode_for(&Value::Null, monitor), None);
        assert_eq!(mode_for(&old, tv), None);
        assert_eq!(mode_for(&old, monitor), Some(Mode { width: 1920, height: 1080, hz: 60 }));
        let mut both = old;
        both["displayModes"] = json!({ "12": { "width": 3840, "height": 2160, "hz": 120 }, "21": null });
        assert_eq!(mode_for(&both, monitor), None);
        assert_eq!(mode_for(&both, tv), Some(Mode { width: 3840, height: 2160, hz: 120 }));
    }
}
