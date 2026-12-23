//! Opening store links, power, and keeping the TV awake.
use crate::util::{err, log, Result};
use std::path::Path;
use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Security::{AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED, SE_SHUTDOWN_NAME, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
use windows::Win32::System::Power::{SetSuspendState, SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

/// Opens a link or program the way double-clicking it would.
pub fn open(target: &str) -> Result<()> {
    let file = HSTRING::from(target);
    let folder = Path::new(target).is_absolute().then(|| Path::new(target).parent()).flatten().map(|p| HSTRING::from(p.as_os_str()));
    // Links may be handled by COM components that need their own apartment.
    let code = std::thread::spawn(move || unsafe {
        let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let folder = folder.as_ref().map_or(PCWSTR::null(), |f| PCWSTR(f.as_ptr()));
        let code = ShellExecuteW(None, w!("open"), &file, None, folder, SW_SHOWNORMAL).0 as isize;
        if com.is_ok() {
            CoUninitialize();
        }
        code
    })
    .join()
    .map_err(|_| "Windows could not open it.")?;
    match code {
        33.. => Ok(()),
        31 => Err("Nothing on this PC can open it. Is the game's launcher installed?".into()),
        _ => Err(format!("Windows could not open it (error {code}).")),
    }
}

/// Keeps the screen on for as long as Couchbox runs.
pub fn keep_awake() {
    std::thread::spawn(|| {
        unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED) };
        // The request lasts as long as the thread that made it.
        loop {
            std::thread::park();
        }
    });
}

pub fn sleep(hibernate: bool) -> bool {
    let result = unsafe {
        (|| -> windows::core::Result<()> {
            let mut token = HANDLE::default();
            OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES, &mut token)?;
            let mut privileges = TOKEN_PRIVILEGES { PrivilegeCount: 1, Privileges: [LUID_AND_ATTRIBUTES { Attributes: SE_PRIVILEGE_ENABLED, ..Default::default() }] };
            LookupPrivilegeValueW(None, SE_SHUTDOWN_NAME, &mut privileges.Privileges[0].Luid)?;
            let adjusted = AdjustTokenPrivileges(token, false, Some(&privileges), 0, None, None);
            let _ = CloseHandle(token);
            adjusted?;
            if SetSuspendState(hibernate, false, false) { Ok(()) } else { Err(windows::core::Error::from_thread()) }
        })()
    };
    if let Err(e) = result {
        log(format!("[power] sleep: {e}"));
        return false;
    }
    true
}

pub fn shut_down(restart: bool) {
    let result = std::process::Command::new("shutdown").args([if restart { "/r" } else { "/s" }, "/t", "0"]).spawn().map_err(err);
    if let Err(e) = result {
        log(format!("[power] {e}"));
    }
}

/// In shell mode Explorer isn't running yet, so start it before leaving.
pub fn ensure_desktop() {
    if !super::process::is_running("explorer.exe") {
        let _ = std::process::Command::new("explorer.exe").spawn();
    }
}
