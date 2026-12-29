//! Freezing, waking and closing an emulator together with everything it started.
use super::window::{self, bring_to_front, covers_monitor};
use std::collections::HashSet;
use std::time::{Duration, Instant};
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, STILL_ACTIVE, WPARAM};
use windows::Win32::System::Diagnostics::ToolHelp::*;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::WindowsAndMessaging::{GetWindow, PostMessageW, ShowWindowAsync, GW_OWNER, SW_MINIMIZE, WM_CLOSE};

#[link(name = "ntdll")]
unsafe extern "system" {
    fn NtSuspendProcess(process: HANDLE) -> i32;
    fn NtResumeProcess(process: HANDLE) -> i32;
}

/// Runs `f` with a handle to a process, if Windows allows it.
pub fn with<R>(pid: u32, access: PROCESS_ACCESS_RIGHTS, f: impl FnOnce(HANDLE) -> R) -> Option<R> {
    let handle = unsafe { OpenProcess(access, false, pid) }.ok()?;
    let result = f(handle);
    let _ = unsafe { CloseHandle(handle) };
    Some(result)
}

struct Entry {
    pid: u32,
    parent: u32,
    exe: String,
}

fn all() -> Vec<Entry> {
    let mut out = Vec::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
        let mut e = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snapshot, &mut e).is_ok();
        while more {
            out.push(Entry { pid: e.th32ProcessID, parent: e.th32ParentProcessID, exe: super::text(&e.szExeFile) });
            more = Process32NextW(snapshot, &mut e).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    out
}

pub fn is_running(exe: &str) -> bool {
    all().iter().any(|e| e.exe.eq_ignore_ascii_case(exe))
}

/// One of these programs is running from this folder. Other copies don't count.
pub fn is_running_in(folder: &str, programs: &[String]) -> bool {
    let root = crate::util::dir_key(folder);
    let here = |pid| crate::util::dir_key(&image(pid)).rsplit_once('\\').is_some_and(|(dir, _)| dir == root);
    all().iter().any(|e| programs.iter().any(|p| e.exe.eq_ignore_ascii_case(p)) && here(e.pid))
}

/// Full path of a process, or empty if Windows won't say.
pub fn image(pid: u32) -> String {
    let name = with(pid, PROCESS_QUERY_LIMITED_INFORMATION, |h| {
        let mut buffer = [0u16; 4096];
        let mut length = buffer.len() as u32;
        let ok = unsafe { QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut length) }.is_ok();
        if ok { super::text(&buffer) } else { String::new() }
    });
    name.unwrap_or_default()
}

fn created(pid: u32) -> Option<u64> {
    with(pid, PROCESS_QUERY_LIMITED_INFORMATION, |h| {
        let (mut made, mut a, mut b, mut c) = Default::default();
        unsafe { GetProcessTimes(h, &mut made, &mut a, &mut b, &mut c) }.ok()?;
        let made: FILETIME = made;
        Some((made.dwHighDateTime as u64) << 32 | made.dwLowDateTime as u64)
    })?
}

/// A process and everything it started. Windows reuses process ids, so a child
/// only counts if it is younger than its parent. Otherwise an unrelated program
/// could be frozen along with the game.
pub fn tree(root: u32) -> Vec<u32> {
    let all = all();
    let mut found = vec![(root, created(root).unwrap_or(0))];
    let mut i = 0;
    while i < found.len() {
        let (parent, born) = found[i];
        for e in all.iter().filter(|e| e.parent == parent && e.pid != parent) {
            if let Some(time) = created(e.pid).filter(|t| *t >= born) {
                if !found.iter().any(|f| f.0 == e.pid) {
                    found.push((e.pid, time));
                }
            }
        }
        i += 1;
    }
    found.into_iter().map(|f| f.0).collect()
}

fn alive(pid: u32) -> bool {
    with(pid, PROCESS_QUERY_LIMITED_INFORMATION, |h| {
        let mut code = 0;
        unsafe { GetExitCodeProcess(h, &mut code) }.is_ok() && code == STILL_ACTIVE.0 as u32
    })
    .unwrap_or(false)
}

/// Main windows of these processes, without the ones owned by another window.
fn windows(pids: &[u32]) -> Vec<HWND> {
    let pids: HashSet<u32> = pids.iter().copied().collect();
    let main = |h: &HWND| pids.contains(&window::pid(*h)) && unsafe { GetWindow(*h, GW_OWNER) }.map_or(true, |o| o.is_invalid());
    window::visible().into_iter().filter(main).collect()
}

/// Minimizes the game's windows, then freezes the whole process tree.
pub fn suspend(pid: u32) {
    let tree = tree(pid);
    for h in windows(&tree) {
        let _ = unsafe { ShowWindowAsync(h, SW_MINIMIZE) };
    }
    std::thread::sleep(Duration::from_millis(350));
    for p in tree {
        with(p, PROCESS_SUSPEND_RESUME, |h| unsafe { NtSuspendProcess(h) });
    }
}

fn wake(tree: &[u32]) {
    for p in tree {
        with(*p, PROCESS_SUSPEND_RESUME, |h| unsafe { NtResumeProcess(h) });
    }
}

/// Unfreezes the tree and restores its windows.
pub fn resume(pid: u32) {
    wake(&tree(pid));
    std::thread::sleep(Duration::from_millis(150));
    front(pid);
}

pub fn front(pid: u32) {
    for h in windows(&tree(pid)) {
        bring_to_front(h);
    }
}

/// Waits until the game's window is up and full screen. Couchbox keeps its loading
/// screen on top until this returns, so the emulator's own menus are never seen.
pub fn wait_game(pid: u32, timeout: Duration) {
    let start = Instant::now();
    let (mut first_seen, mut stable) = (None, 0);
    while start.elapsed() < timeout && alive(pid) {
        let found = windows(&tree(pid));
        if !found.is_empty() {
            first_seen.get_or_insert_with(Instant::now);
        }
        stable = if found.into_iter().any(covers_monitor) { stable + 1 } else { 0 };
        // Some games render in a window: accept any window after a grace period.
        if stable >= 3 || first_seen.is_some_and(|t: Instant| t.elapsed() >= Duration::from_secs(12)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// Asks the game to close so the emulator can save, then forces it.
pub fn close(pid: u32, timeout: Duration) {
    // A suspended game can't answer, so wake it first.
    let first = tree(pid);
    wake(&first);
    for h in windows(&first) {
        let _ = unsafe { PostMessageW(Some(h), WM_CLOSE, WPARAM(0), LPARAM(0)) };
    }
    let start = Instant::now();
    while alive(pid) {
        if start.elapsed() >= timeout {
            for p in tree(pid) {
                with(p, PROCESS_TERMINATE, |h| unsafe { TerminateProcess(h, 1) });
            }
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command};

    /// A real window covering its screen, started by a parent process like some emulators do.
    fn fake_game() -> Child {
        let script = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; \
            $f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds; [Windows.Forms.Application]::Run($f)";
        Command::new("cmd").raw_arg(format!("/c powershell -NoProfile -STA -Command \"{script}\"")).creation_flags(0x0800_0000).spawn().unwrap()
    }

    fn cpu_time(pids: &[u32]) -> u64 {
        pids.iter()
            .filter_map(|p| {
                with(*p, PROCESS_QUERY_LIMITED_INFORMATION, |h| {
                    let (mut a, mut b, mut kernel, mut user): (FILETIME, FILETIME, FILETIME, FILETIME) = Default::default();
                    unsafe { GetProcessTimes(h, &mut a, &mut b, &mut kernel, &mut user) }.ok()?;
                    Some(kernel.dwLowDateTime as u64 + user.dwLowDateTime as u64)
                })?
            })
            .sum()
    }

    #[test]
    fn a_game_is_found_frozen_resumed_and_closed() {
        let mut child = fake_game();
        let pid = child.id();
        let start = Instant::now();
        wait_game(pid, Duration::from_secs(40));
        assert!(start.elapsed() < Duration::from_secs(39), "no window appeared");
        let pids = tree(pid);
        assert!(pids.len() >= 2, "the child process belongs to the game");
        assert!(!pids.contains(&std::process::id()));
        assert!(windows(&pids).into_iter().any(covers_monitor));

        suspend(pid);
        assert!(windows(&pids).into_iter().all(window::is_minimized));
        let before = cpu_time(&pids);
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(cpu_time(&pids), before, "a frozen game uses no processor time");

        resume(pid);
        std::thread::sleep(Duration::from_millis(500));
        assert!(windows(&pids).into_iter().any(covers_monitor), "the window is back");

        suspend(pid);
        let start = Instant::now();
        close(pid, Duration::from_secs(12));
        assert!(start.elapsed() < Duration::from_secs(11), "it closed on request, without force");
        assert!(child.wait().is_ok());
    }

    #[test]
    fn a_port_is_running_only_from_its_own_folder() {
        let (dir, other) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let exe = dir.path().join("CouchboxPort.exe");
        std::fs::copy("C:\\Windows\\System32\\ping.exe", &exe).unwrap();
        let programs = ["Other.exe".to_string(), "couchboxport.EXE".to_string()];
        let running = |d: &tempfile::TempDir| is_running_in(d.path().to_str().unwrap(), &programs);
        assert!(!running(&dir));
        let mut child = Command::new(&exe).args(["-n", "60", "127.0.0.1"]).creation_flags(0x0800_0000).stdout(std::process::Stdio::null()).spawn().unwrap();
        assert!(running(&dir));
        assert!(!running(&other));
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(!running(&dir));
    }

    #[test]
    fn a_game_that_ignores_the_request_is_forced() {
        let mut child = Command::new("ping").args(["-n", "60", "127.0.0.1"]).creation_flags(0x0800_0000).stdout(std::process::Stdio::null()).spawn().unwrap();
        close(child.id(), Duration::from_millis(400));
        assert!(!child.wait().unwrap().success());
    }
}

pub fn available_mb() -> Option<u64> {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    unsafe { GlobalMemoryStatusEx(&mut m) }.ok()?;
    Some(m.ullAvailPhys >> 20)
}

pub fn working_mb(root: u32) -> Option<u64> {
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    let mut bytes = 0u64;
    for pid in tree(root) {
        bytes += with(pid, PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, |h| {
            let mut m = PROCESS_MEMORY_COUNTERS::default();
            unsafe { K32GetProcessMemoryInfo(h, &mut m, size_of::<PROCESS_MEMORY_COUNTERS>() as u32) }
                .as_bool().then_some(m.WorkingSetSize as u64)
        }).flatten().unwrap_or(0);
    }
    (bytes > 0).then_some(bytes >> 20)
}
