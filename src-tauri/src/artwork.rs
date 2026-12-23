//! The queue of games waiting for IGDB info. One request at a time: pause and
//! cancel take effect between games, so half-downloaded art never counts as done.
use crate::scanner::Game;
use crate::stores::Transfer;
use crate::util::Result;
use parking_lot::{Condvar, Mutex};
use serde_json::{json, Value};
use std::collections::VecDeque;

#[derive(Default)]
struct State {
    pending: VecDeque<Game>,
    current: Option<Game>,
    done: usize,
    total: usize,
    paused: bool,
    cancelled: bool,
    result: Option<Value>,
}

pub struct ArtworkQueue {
    state: Mutex<State>,
    changed: Condvar,
}

impl ArtworkQueue {
    pub fn new(games: Vec<Game>) -> Self {
        let state = State { total: games.len(), pending: games.into(), ..Default::default() };
        Self { state: Mutex::new(state), changed: Condvar::new() }
    }

    pub fn entries(&self) -> Vec<Transfer> {
        let s = self.state.lock();
        let Some(next) = s.current.as_ref().or(s.pending.front()).filter(|_| !s.cancelled) else { return Vec::new() };
        let phase = if s.paused { "Paused" } else { "Game info" };
        let mut out = vec![Transfer { id: "igdb".into(), game: next.id.clone(), name: next.name.clone(), phase, done: Some(s.done as u64), total: Some(s.total as u64), ..Default::default() }];
        let waiting = s.pending.iter().skip(usize::from(s.current.is_none()));
        out.extend(waiting.map(|g| Transfer { id: format!("art-{}", g.id), game: g.id.clone(), name: g.name.clone(), phase: "Queued", ..Default::default() }));
        out
    }

    pub fn control(&self, action: &str, id: &str) {
        let mut s = self.state.lock();
        match action {
            "toggle" => s.paused = !s.paused,
            "cancel" => s.cancelled = true,
            "next" => {
                let index = s.pending.iter().position(|g| id.strip_prefix("art-") == Some(&g.id));
                if let Some(g) = index.and_then(|i| s.pending.remove(i)) {
                    s.pending.push_front(g);
                }
            }
            _ => {}
        }
        self.changed.notify_all();
    }

    /// Works through the queue. The result is also handed to everyone in `wait`.
    pub fn run(&self, fetch: impl Fn(&Game) -> Result<()>, progress: impl Fn(&Game, usize, usize)) -> Value {
        let mut error = None;
        loop {
            let game = {
                let mut s = self.state.lock();
                while s.paused && !s.cancelled && !s.pending.is_empty() {
                    self.changed.wait(&mut s);
                }
                if s.cancelled {
                    break;
                }
                let Some(g) = s.pending.pop_front() else { break };
                s.current = Some(g.clone());
                g
            };
            if let Err(e) = fetch(&game) {
                error = Some(e);
                break;
            }
            let (done, total) = {
                let mut s = self.state.lock();
                s.done += 1;
                (s.done, s.total)
            };
            progress(&game, done, total);
            self.state.lock().current = None;
        }
        let mut s = self.state.lock();
        s.current = None;
        let result = match error {
            Some(e) => json!({ "ok": false, "error": e }),
            None => json!({ "ok": true, "count": s.done, "cancelled": s.cancelled }),
        };
        s.result = Some(result.clone());
        self.changed.notify_all();
        result
    }

    pub fn wait(&self) -> Value {
        let mut s = self.state.lock();
        loop {
            if let Some(r) = &s.result {
                return r.clone();
            }
            self.changed.wait(&mut s);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    fn games() -> Vec<Game> {
        ["alpha", "beta", "gamma"].map(|id| Game { id: id.into(), name: id.into(), ..Default::default() }).into()
    }

    #[test]
    fn prioritizing_and_pausing_take_effect_between_games() {
        let queue = Arc::new(ArtworkQueue::new(games()));
        let seen = Arc::new(Mutex::new(Vec::new()));
        let (q, s) = (queue.clone(), seen.clone());
        let worker = std::thread::spawn(move || {
            q.run(|g| { s.lock().push(g.id.clone()); Ok(()) }, |_, n, _| if n == 1 { q.control("toggle", "") })
        });
        while queue.entries().first().is_none_or(|e| e.phase != "Paused") || queue.entries()[0].name == "alpha" {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(*seen.lock(), ["alpha"]);
        queue.control("next", "art-gamma");
        queue.control("toggle", "");
        assert_eq!(worker.join().unwrap(), json!({ "ok": true, "count": 3, "cancelled": false }));
        assert_eq!(*seen.lock(), ["alpha", "gamma", "beta"]);
        assert!(queue.entries().is_empty());
        assert_eq!(queue.wait()["count"], 3);
    }

    #[test]
    fn cancelling_while_paused_releases_the_worker() {
        let queue = Arc::new(ArtworkQueue::new(games()));
        queue.control("toggle", "");
        let q = queue.clone();
        let worker = std::thread::spawn(move || q.run(|_| panic!("unexpected lookup"), |_, _, _| {}));
        queue.control("cancel", "");
        assert_eq!(worker.join().unwrap(), json!({ "ok": true, "count": 0, "cancelled": true }));
        assert!(queue.entries().is_empty());
    }
}
