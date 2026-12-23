//! Small, memory-only Quick Resume preview. Never request a desktop DC.
use super::{process, window};
use windows::Win32::{Foundation::RECT, Graphics::Gdi::*, UI::WindowsAndMessaging::GetClientRect};

pub fn capture(root: u32) -> Option<Vec<u8>> {
    let h = window::foreground()?;
    if window::is_minimized(h) || !process::tree(root).contains(&window::pid(h)) {
        return None;
    }
    let mut area = RECT::default();
    const W: i32 = 256;
    const H: i32 = 144;
    unsafe {
        GetClientRect(h, &mut area).ok()?;
        if area.right < W || area.bottom < H {
            return None;
        }
        let src = GetDC(Some(h));
        if src.0.is_null() {
            return None;
        }
        let dst = CreateCompatibleDC(Some(src));
        let result = (|| {
            if dst.0.is_null() {
                return None;
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: W,
                    biHeight: -H,
                    biPlanes: 1,
                    biBitCount: 32,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut raw = std::ptr::null_mut();
            let bmp = CreateDIBSection(Some(src), &info, DIB_RGB_COLORS, &mut raw, None, 0).ok()?;
            let old = SelectObject(dst, HGDIOBJ(bmp.0));
            let ok = !raw.is_null()
                && !old.0.is_null()
                && window::foreground() == Some(h)
                && StretchBlt(
                    dst,
                    0,
                    0,
                    W,
                    H,
                    Some(src),
                    0,
                    0,
                    area.right,
                    area.bottom,
                    SRCCOPY,
                )
                .as_bool()
                && GdiFlush().as_bool()
                && window::foreground() == Some(h);
            let image = if ok {
                // Read before releasing the top-down BGRA DIB, and discard blank GPU surfaces.
                let pixels = std::slice::from_raw_parts(raw.cast::<u8>(), (W * H * 4) as usize);
                let mut rgba = pixels.to_vec();
                for px in rgba.chunks_exact_mut(4) {
                    px.swap(0, 2);
                    px[3] = 255;
                }
                rgba.chunks_exact(4)
                    .any(|p| p[0] > 8 || p[1] > 8 || p[2] > 8)
                    .then_some(rgba)
            } else {
                None
            };
            let _ = SelectObject(dst, old);
            let _ = DeleteObject(HGDIOBJ(bmp.0));
            image
        })();
        if !dst.0.is_null() {
            let _ = DeleteDC(dst);
        }
        let _ = ReleaseDC(Some(h), src);
        result
    }
}
