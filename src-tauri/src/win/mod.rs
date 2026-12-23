//! Everything that talks to Windows directly.
pub mod audio;
pub mod display;
pub mod process;
pub mod preview;
pub mod registry;
pub mod system;
pub mod watcher;
pub mod window;
pub mod xinput;

/// Text up to the first NUL.
pub fn text(buffer: &[u16]) -> String {
    let end = buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len());
    String::from_utf16_lossy(&buffer[..end])
}

/// COM for the current thread, released when dropped.
pub struct Com(bool);

impl Com {
    pub fn start() -> Self {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
        Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }
}
