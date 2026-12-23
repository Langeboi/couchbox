//! Finding, measuring and moving other programs' windows.
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_MENU};
use windows::Win32::UI::WindowsAndMessaging::*;

/// Every top-level window that is visible.
pub fn visible() -> Vec<HWND> {
    unsafe extern "system" fn add(h: HWND, list: LPARAM) -> BOOL {
        if unsafe { IsWindowVisible(h) }.as_bool() {
            unsafe { &mut *(list.0 as *mut Vec<HWND>) }.push(h);
        }
        true.into()
    }
    let mut list: Vec<HWND> = Vec::new();
    let _ = unsafe { EnumWindows(Some(add), LPARAM(&mut list as *mut _ as isize)) };
    list
}

pub fn pid(h: HWND) -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    pid
}

pub fn rect(h: HWND) -> Option<RECT> {
    let mut r = RECT::default();
    unsafe { GetWindowRect(h, &mut r) }.ok().map(|_| r)
}

pub fn monitor_info(m: HMONITOR) -> Option<MONITORINFO> {
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    unsafe { GetMonitorInfoW(m, &mut info) }.as_bool().then_some(info)
}

pub fn monitor(h: HWND) -> HMONITOR {
    unsafe { MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST) }
}

pub fn is_minimized(h: HWND) -> bool {
    unsafe { IsIconic(h) }.as_bool()
}

/// True when the window covers its whole monitor (borderless or exclusive full screen).
pub fn covers_monitor(h: HWND) -> bool {
    let (Some(r), Some(m)) = (rect(h), monitor_info(monitor(h))) else { return false };
    let m = m.rcMonitor;
    !is_minimized(h) && r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
}

/// The window being used right now.
pub fn foreground() -> Option<HWND> {
    Some(unsafe { GetForegroundWindow() }).filter(|h| !h.is_invalid())
}

/// Shows a window above everything else without taking focus from the game.
pub fn float(h: HWND, to: crate::overlay::Area) {
    let _ = unsafe { SetWindowPos(h, Some(HWND_TOPMOST), to.x, to.y, to.width, to.height, SWP_NOACTIVATE | SWP_SHOWWINDOW) };
}

pub fn hide(h: HWND) {
    let _ = unsafe { ShowWindow(h, SW_HIDE) };
}

pub fn bring_to_front(h: HWND) {
    unsafe {
        if is_minimized(h) {
            let _ = ShowWindow(h, SW_RESTORE);
        }
        let _ = SetForegroundWindow(h);
        if GetForegroundWindow() != h {
            // Tapping Alt lets a background process take the foreground.
            keybd_event(VK_MENU.0 as u8, 0, Default::default(), 0);
            keybd_event(VK_MENU.0 as u8, 0, KEYEVENTF_KEYUP, 0);
            let _ = SetForegroundWindow(h);
        }
    }
}
