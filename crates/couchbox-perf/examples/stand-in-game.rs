//! A full screen Direct3D 11 window that draws at about 50 FPS until it is closed.
//! The smoke test plays it to check the performance overlay.
#![windows_subsystem = "windows"]

#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() -> windows::core::Result<()> {
    use std::time::{Duration, Instant};
    use windows::core::w;
    use windows::Win32::Foundation::{HMODULE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_WARP;
    use windows::Win32::Graphics::Direct3D11::*;
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_MODE_DESC, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::*;
    use windows::Win32::UI::WindowsAndMessaging::*;

    unsafe extern "system" fn events(h: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        if message == WM_DESTROY {
            unsafe { PostQuitMessage(0) };
        }
        unsafe { DefWindowProcW(h, message, w, l) }
    }

    unsafe {
        let class = WNDCLASSW { lpfnWndProc: Some(events), lpszClassName: w!("StandInGame"), ..Default::default() };
        RegisterClassW(&class);
        let (width, height) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
        let window = CreateWindowExW(WINDOW_EX_STYLE(0), class.lpszClassName, w!("Stand-in game"), WS_POPUP | WS_VISIBLE,
            0, 0, width, height, None, None, None, None)?;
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
        let (mut chain, mut device, mut context) = (None, None, None);
        D3D11CreateDeviceAndSwapChain(None, D3D_DRIVER_TYPE_WARP, HMODULE::default(), D3D11_CREATE_DEVICE_FLAG(0), None,
            D3D11_SDK_VERSION, Some(&desc), Some(&mut chain), Some(&mut device), None, Some(&mut context))?;
        let (Some(chain), Some(device), Some(context)) = (chain, device, context) else { return Ok(()) };
        let back: ID3D11Texture2D = chain.GetBuffer(0)?;
        let mut view = None;
        device.CreateRenderTargetView(&back, None, Some(&mut view))?;
        let start = Instant::now();
        loop {
            let mut message = MSG::default();
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                if message.message == WM_QUIT {
                    return Ok(());
                }
                DispatchMessageW(&message);
            }
            if let Some(view) = &view {
                let light = 0.25 + 0.1 * start.elapsed().as_secs_f32().sin();
                context.ClearRenderTargetView(view, &[0.1, light, 0.3, 1.0]);
            }
            let _ = chain.Present(0, DXGI_PRESENT(0));
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}
