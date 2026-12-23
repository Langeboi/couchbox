//! Reads a real window drawing through Direct3D 11, so it needs Windows and the right
//! to trace. Run with COUCHBOX_PERF_LIVE=1 from an elevated prompt.
#![cfg(windows)]

use std::time::{Duration, Instant};

use couchbox_perf::{grant_script, user_sid, FrameTiming, Monitor};
use windows::core::w;
use windows::Win32::Foundation::HMODULE;
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_WARP;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_MODE_DESC, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

fn enabled() -> bool {
    std::env::var_os("COUCHBOX_PERF_LIVE").is_some()
}

fn swap_chain() -> IDXGISwapChain {
    unsafe {
        let window = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("Couchbox test"),
            WS_OVERLAPPEDWINDOW | WS_VISIBLE, 0, 0, 640, 360, None, None, None, None).unwrap();
        let desc = DXGI_SWAP_CHAIN_DESC {
            BufferDesc: DXGI_MODE_DESC { Format: DXGI_FORMAT_R8G8B8A8_UNORM, ..Default::default() },
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
            BufferCount: 2,
            OutputWindow: window,
            Windowed: true.into(),
            SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
            Flags: 0,
        };
        let mut chain = None;
        D3D11CreateDeviceAndSwapChain(None, D3D_DRIVER_TYPE_WARP, HMODULE::default(),
            D3D11_CREATE_DEVICE_FLAG(0), None, D3D11_SDK_VERSION, Some(&desc), Some(&mut chain),
            None, None, None).unwrap();
        chain.unwrap()
    }
}

#[test]
fn measures_a_real_window() {
    if !enabled() {
        return;
    }
    let mut monitor = Monitor::start();
    assert_eq!(monitor.frame_timing(), FrameTiming::Ready);
    monitor.set_game(&[std::process::id()]);

    let chain = swap_chain();
    let started = Instant::now();
    let mut frames = 0;
    while started.elapsed() < Duration::from_secs(4) {
        // A visibility check must not count as a frame.
        let _ = unsafe { chain.Present(0, DXGI_PRESENT_TEST) };
        unsafe { chain.Present(0, DXGI_PRESENT(0)) }.ok().unwrap();
        frames += 1;
        std::thread::sleep(Duration::from_millis(20));
    }
    let expected = frames as f32 / started.elapsed().as_secs_f32();
    monitor.sample();
    std::thread::sleep(Duration::from_millis(200));
    let reading = monitor.sample();
    println!("expected {expected:.1} FPS, reading {reading:#?}");

    let stats = reading.frames.expect("no frames were seen");
    assert!((stats.fps - expected).abs() < expected * 0.1, "{} against {expected}", stats.fps);
    assert!(stats.history.len() > 60);
    assert!(reading.cpu.is_some());
    assert!(reading.ram_used.unwrap() < reading.ram_total.unwrap());

    // Another program's frames are not the game's.
    monitor.set_game(&[4]);
    std::thread::sleep(Duration::from_millis(200));
    assert!(monitor.sample().frames.is_none());

    // The session has to be gone after a stop, or the next start would fail.
    drop(monitor);
    assert_eq!(Monitor::start().frame_timing(), FrameTiming::Ready);
}

#[test]
fn permission_script_adds_the_user_and_can_run_twice() {
    if !enabled() {
        return;
    }
    let sid = user_sid().unwrap();
    let grant = grant_script(&sid);
    let check = format!("if ((Get-LocalGroupMember -SID S-1-5-32-559).SID.Value -notcontains '{sid}') {{ exit 3 }}");
    for script in [&grant, &grant, &check] {
        let out = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script]).output().unwrap();
        assert!(out.status.success(), "{script}: {:?} {}", out.status, String::from_utf8_lossy(&out.stderr));
    }
}
