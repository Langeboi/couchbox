//! Readings for the Couchbox performance overlay.
//!
//! Frame timing comes from Event Tracing for Windows, the same source PresentMon
//! uses. Nothing is loaded into the game, and no kernel driver is installed.

mod frames;
#[cfg(windows)]
mod etw;
#[cfg(windows)]
mod permission;
#[cfg(windows)]
mod system;

use serde::Serialize;

pub use frames::{FrameLog, FrameStats, Source};
#[cfg(windows)]
pub use permission::{grant_script, request_frame_timing, user_sid};

/// Whether frame timing can be read. System readings work in every state.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state", content = "message")]
pub enum FrameTiming {
    Ready,
    /// The user is not in Performance Log Users yet. See `request_frame_timing`.
    NeedsPermission,
    Failed(String),
}

/// One overlay update. A reading that is unavailable on this PC is `None`.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub frames: Option<FrameStats>,
    /// Percent, 0 to 100.
    pub cpu: Option<f32>,
    pub gpu: Option<f32>,
    pub gpu_temp_c: Option<f32>,
    pub vram_used: Option<u64>,
    pub vram_total: Option<u64>,
    pub ram_used: Option<u64>,
    pub ram_total: Option<u64>,
}

#[cfg(windows)]
pub struct Monitor {
    trace: Result<etw::Trace, FrameTiming>,
    system: system::System,
}

#[cfg(windows)]
impl Monitor {
    /// Starts reading. Create this when the overlay is switched on and drop it when
    /// it is switched off, so nothing runs in the background without a reason.
    pub fn start() -> Self {
        Self { trace: etw::Trace::start(), system: system::System::new() }
    }

    pub fn frame_timing(&self) -> FrameTiming {
        match &self.trace {
            Ok(_) => FrameTiming::Ready,
            Err(state) => state.clone(),
        }
    }

    /// Sets the processes whose frames count as the game.
    pub fn set_game(&self, pids: &[u32]) {
        if let Ok(trace) = &self.trace {
            trace.set_game(pids);
        }
    }

    /// Takes a reading. Loads are averaged since the previous call, so call it on a
    /// steady timer (two to four times a second).
    pub fn sample(&mut self) -> Snapshot {
        let mut out = self.system.sample();
        out.frames = self.trace.as_ref().ok().and_then(|t| t.stats());
        out
    }
}
