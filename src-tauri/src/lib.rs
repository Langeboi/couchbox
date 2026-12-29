//! Couchbox: a controller-first frontend for a Windows PC under the TV.
// Parts of the Windows side have no use elsewhere, where the app is only built for testing.
#![cfg_attr(not(windows), allow(dead_code))]

mod app;
mod artwork;
mod commands;
mod companion;
mod displays;
mod emulators;
mod launcher;
mod metadata;
mod mods;
mod nas;
mod overlay;
mod pc_session;
mod pcsx2;
mod ports;
mod profiles;
mod saves;
mod scanner;
mod smart_launch;
mod store;
mod stores;
mod tracker;
mod updates;
mod util;
#[cfg(windows)]
mod win;

pub use app::run;
