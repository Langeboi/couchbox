//! Screens and their modes. Mode changes are temporary and never written to the registry.
use super::text;
use crate::displays::{Display, Mode};
use std::collections::HashMap;
use windows::core::{BOOL, PCWSTR};
use windows::Win32::Devices::Display::*;
use windows::Win32::Foundation::{ERROR_SUCCESS, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::{EDD_GET_DEVICE_INTERFACE_NAME, MONITORINFOF_PRIMARY};

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

fn blank() -> DEVMODEW {
    DEVMODEW { dmSize: size_of::<DEVMODEW>() as u16, ..Default::default() }
}

fn mode_at(device: &str, index: ENUM_DISPLAY_SETTINGS_MODE) -> Option<DEVMODEW> {
    let mut m = blank();
    unsafe { EnumDisplaySettingsW(PCWSTR(wide(device).as_ptr()), index, &mut m) }.as_bool().then_some(m)
}

fn mode_of(m: &DEVMODEW) -> Mode {
    Mode { width: m.dmPelsWidth, height: m.dmPelsHeight, hz: m.dmDisplayFrequency }
}

/// The names people know their screens by, keyed by lowercase device path.
fn friendly_names() -> HashMap<String, String> {
    let mut names = HashMap::new();
    unsafe {
        let (mut path_count, mut mode_count) = (0, 0);
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut path_count, &mut mode_count) != ERROR_SUCCESS {
            return names;
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); path_count as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); mode_count as usize];
        if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut path_count, paths.as_mut_ptr(), &mut mode_count, modes.as_mut_ptr(), None) != ERROR_SUCCESS {
            return names;
        }
        for p in &paths[..path_count as usize] {
            let mut target = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
            target.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME;
            target.header.size = size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32;
            target.header.adapterId = p.targetInfo.adapterId;
            target.header.id = p.targetInfo.id;
            if DisplayConfigGetDeviceInfo(&mut target.header) == 0 {
                names.insert(text(&target.monitorDevicePath).to_lowercase(), text(&target.monitorFriendlyDeviceName));
            }
        }
    }
    names
}

/// A number that stays the same for a screen on the same port, small enough for JavaScript.
fn id_for(path: &str) -> i64 {
    let hash = path.to_lowercase().bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100_0000_01b3));
    (hash >> 11) as i64
}

fn monitors() -> Vec<MONITORINFOEXW> {
    unsafe extern "system" fn add(m: HMONITOR, _: HDC, _: *mut RECT, list: LPARAM) -> BOOL {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if unsafe { GetMonitorInfoW(m, &mut info as *mut _ as *mut MONITORINFO) }.as_bool() {
            unsafe { &mut *(list.0 as *mut Vec<MONITORINFOEXW>) }.push(info);
        }
        true.into()
    }
    let mut list: Vec<MONITORINFOEXW> = Vec::new();
    let _ = unsafe { EnumDisplayMonitors(None, None, Some(add), LPARAM(&mut list as *mut _ as isize)) };
    list
}

pub fn all() -> Vec<Display> {
    let names = friendly_names();
    monitors()
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let device = text(&m.szDevice);
            let mut screen = DISPLAY_DEVICEW { cb: size_of::<DISPLAY_DEVICEW>() as u32, ..Default::default() };
            let found = unsafe { EnumDisplayDevicesW(PCWSTR(wide(&device).as_ptr()), 0, &mut screen, EDD_GET_DEVICE_INTERFACE_NAME) }.as_bool();
            let path = Some(text(&screen.DeviceID)).filter(|p| found && !p.is_empty()).unwrap_or_else(|| device.clone());
            let r = m.monitorInfo.rcMonitor;
            let hz = mode_at(&device, ENUM_CURRENT_SETTINGS).map_or(0, |m| m.dmDisplayFrequency);
            Display {
                id: id_for(&path),
                name: names.get(&path.to_lowercase()).filter(|n| !n.is_empty()).cloned().unwrap_or_else(|| format!("Display {}", i + 1)),
                device,
                primary: m.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                x: r.left,
                y: r.top,
                mode: Mode { width: (r.right - r.left) as u32, height: (r.bottom - r.top) as u32, hz },
            }
        })
        .collect()
}

/// Every 32-bit color mode a screen supports, largest and fastest first.
pub fn modes(device: &str) -> Vec<Mode> {
    let mut out: Vec<Mode> = (0..)
        .map_while(|i| mode_at(device, ENUM_DISPLAY_SETTINGS_MODE(i)))
        .filter(|m| m.dmBitsPerPel == 32)
        .map(|m| mode_of(&m))
        .collect();
    out.sort_by_key(|m| std::cmp::Reverse((m.width, m.height, m.hz)));
    out.dedup();
    out
}

pub fn set_mode(device: &str, mode: Mode) -> bool {
    let Some(mut m) = mode_at(device, ENUM_CURRENT_SETTINGS) else { return false };
    m.dmPelsWidth = mode.width;
    m.dmPelsHeight = mode.height;
    m.dmDisplayFrequency = mode.hz;
    m.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY;
    let result = unsafe { ChangeDisplaySettingsExW(PCWSTR(wide(device).as_ptr()), Some(&m), None, CDS_FULLSCREEN, None) };
    result == DISP_CHANGE_SUCCESSFUL
}

/// Back to the mode saved in Windows.
pub fn reset_mode(device: &str) {
    unsafe { ChangeDisplaySettingsExW(PCWSTR(wide(device).as_ptr()), None, None, CDS_TYPE(0), None) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screens_have_stable_ids_and_real_modes() {
        let screens = all();
        assert_eq!(screens, all());
        assert_eq!(screens.iter().filter(|d| d.primary).count(), 1);
        for d in &screens {
            assert!(d.id > 0 && d.id < 1 << 53 && !d.name.is_empty(), "{d:?}");
            assert!(modes(&d.device).iter().any(|m| (m.width, m.height) == (d.mode.width, d.mode.height)), "{d:?}");
        }
    }

    #[test]
    fn a_temporary_mode_is_applied_and_reset() {
        let screen = all().into_iter().find(|d| d.primary).unwrap();
        let other = modes(&screen.device).into_iter().find(|m| (m.width, m.height) != (screen.mode.width, screen.mode.height) && m.width >= 1024);
        let Some(other) = other else { return };
        if !set_mode(&screen.device, other) {
            return; // Virtual screens may refuse.
        }
        let during = all().into_iter().find(|d| d.id == screen.id).unwrap();
        reset_mode(&screen.device);
        assert_eq!((during.mode.width, during.mode.height), (other.width, other.height));
        assert_eq!(all().into_iter().find(|d| d.id == screen.id).unwrap().mode, screen.mode);
    }
}
