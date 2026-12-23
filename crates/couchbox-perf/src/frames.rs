use std::collections::{HashMap, VecDeque};

use serde::Serialize;

/// Where a present was seen. A Direct3D game also raises the kernel event for the
/// same frame, so the kernel count is only used when no runtime event exists
/// (Vulkan and OpenGL, which most emulators use).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Source {
    Runtime,
    Kernel,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameStats {
    pub fps: f32,
    pub frame_ms: f32,
    /// Recent frame times in milliseconds, oldest first, for the graph.
    pub history: Vec<f32>,
}

const HISTORY: usize = 120;
/// FPS is averaged over this many seconds.
const WINDOW: f64 = 1.0;
/// No new frame for this long means the game is paused, loading or gone.
const STALE: f64 = 2.0;
/// Enough for one window at 1000 FPS.
const KEEP: usize = 1024;

/// Present times in seconds, one series for each window the game draws to.
#[derive(Default)]
pub struct FrameLog {
    series: HashMap<(Source, u32, u64), VecDeque<f64>>,
}

impl FrameLog {
    pub fn clear(&mut self) {
        self.series.clear();
    }

    pub fn push(&mut self, source: Source, pid: u32, target: u64, time: f64) {
        let s = self.series.entry((source, pid, target)).or_default();
        // Buffers from different CPU cores can arrive slightly out of order.
        let at = s.iter().rposition(|&t| t <= time).map_or(0, |i| i + 1);
        s.insert(at, time);
        if s.len() > KEEP {
            s.pop_front();
        }
    }

    pub fn stats(&mut self, now: f64) -> Option<FrameStats> {
        self.series.retain(|_, s| s.back().is_some_and(|&t| now - t < STALE));
        let recent = |s: &VecDeque<f64>| {
            let last = s.back().copied().unwrap_or_default();
            s.iter().rev().take_while(|&&t| last - t <= WINDOW).count()
        };
        // The busiest series is the game; others are launcher or menu windows.
        let busiest = |source: Source| {
            self.series.iter()
                .filter(|(k, _)| k.0 == source)
                .map(|(_, s)| (recent(s), s))
                .filter(|(n, _)| *n >= 2)
                .max_by_key(|(n, _)| *n)
        };
        let (n, s) = busiest(Source::Runtime).or_else(|| busiest(Source::Kernel))?;
        let span = s[s.len() - 1] - s[s.len() - n];
        if span <= 0.0 {
            return None;
        }
        let mean = span / (n - 1) as f64;
        let first = s.len().saturating_sub(HISTORY + 1);
        let history = s.iter().skip(first).zip(s.iter().skip(first + 1))
            .map(|(a, b)| ((b - a) * 1000.0) as f32)
            .collect();
        Some(FrameStats { fps: (1.0 / mean) as f32, frame_ms: (mean * 1000.0) as f32, history })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(log: &mut FrameLog, source: Source, target: u64, fps: f64, seconds: f64) {
        for i in 0..=(fps * seconds) as usize {
            log.push(source, 7, target, i as f64 / fps);
        }
    }

    #[test]
    fn reports_a_steady_rate() {
        let mut log = FrameLog::default();
        fill(&mut log, Source::Runtime, 1, 60.0, 3.0);
        let s = log.stats(3.0).unwrap();
        assert!((s.fps - 60.0).abs() < 0.1, "{}", s.fps);
        assert!((s.frame_ms - 16.67).abs() < 0.05);
        assert_eq!(s.history.len(), HISTORY);
    }

    #[test]
    fn does_not_count_a_direct3d_frame_twice() {
        let mut log = FrameLog::default();
        fill(&mut log, Source::Runtime, 1, 30.0, 2.0);
        fill(&mut log, Source::Kernel, 0, 60.0, 2.0);
        assert!((log.stats(2.0).unwrap().fps - 30.0).abs() < 0.1);
    }

    #[test]
    fn uses_kernel_events_without_a_runtime() {
        let mut log = FrameLog::default();
        fill(&mut log, Source::Kernel, 0, 50.0, 2.0);
        assert!((log.stats(2.0).unwrap().fps - 50.0).abs() < 0.1);
    }

    #[test]
    fn picks_the_busiest_window() {
        let mut log = FrameLog::default();
        fill(&mut log, Source::Runtime, 1, 5.0, 2.0);
        fill(&mut log, Source::Runtime, 2, 60.0, 2.0);
        assert!((log.stats(2.0).unwrap().fps - 60.0).abs() < 0.1);
    }

    #[test]
    fn sorts_late_events() {
        let mut log = FrameLog::default();
        for t in [0.0, 0.02, 0.01, 0.03] {
            log.push(Source::Runtime, 7, 1, t);
        }
        let s = log.stats(0.03).unwrap();
        assert!(s.history.iter().all(|&ms| (ms - 10.0).abs() < 0.01), "{:?}", s.history);
    }

    #[test]
    fn goes_blank_when_frames_stop() {
        let mut log = FrameLog::default();
        fill(&mut log, Source::Runtime, 1, 60.0, 1.0);
        assert!(log.stats(1.5).is_some());
        assert!(log.stats(4.0).is_none());
    }
}
