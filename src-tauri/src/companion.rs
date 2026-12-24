//! Read-only LAN dashboard. Never expose the Tauri command dispatcher or serialize app config.
use crate::{
    app::App,
    util::{err, Result},
};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream, UdpSocket},
    sync::{
        atomic::{AtomicU64, Ordering::SeqCst},
        Arc,
    },
    time::{Duration, Instant},
};

// Poll only while a paired dashboard is visible. Allow for one missed refresh.
static LAST_VIEW: parking_lot::Mutex<Option<Instant>> = parking_lot::Mutex::new(None);
pub fn watching() -> bool {
    LAST_VIEW
        .lock()
        .is_some_and(|t| t.elapsed() < Duration::from_secs(12))
}

static GENERATION: AtomicU64 = AtomicU64::new(0);

pub fn pair(app: &Arc<App>, start: bool) -> Result<Value> {
    let id = GENERATION.fetch_add(1, SeqCst) + 1;
    *LAST_VIEW.lock() = None;
    if !start {
        return Ok(Value::Null);
    }
    // UDP connect selects the route without sending a packet.
    let route = UdpSocket::bind("0.0.0.0:0").map_err(err)?;
    route.connect("192.0.2.1:80").map_err(err)?;
    let std::net::IpAddr::V4(ip) = route.local_addr().map_err(err)?.ip() else {
        return Err("IPv4 required".into());
    };
    if !ip.is_private() {
        return Err("Use a private home network".into());
    }
    let server = TcpListener::bind((ip, 0)).map_err(err)?;
    server.set_nonblocking(true).map_err(err)?;
    let host = server.local_addr().map_err(err)?.to_string();
    let mut random = [0u8; 24];
    getrandom::fill(&mut random).map_err(err)?;
    let token: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let url = format!("http://{host}/#{token}");
    let weak = Arc::downgrade(app);
    std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(3600);
        while GENERATION.load(SeqCst) == id && Instant::now() < until {
            match server.accept() {
                Ok((mut stream, peer)) if matches!(peer.ip(),std::net::IpAddr::V4(v) if Ipv4Addr::is_private(&v)) =>
                {
                    let Some(app) = weak.upgrade() else { break };
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
                    let mut buf = [0; 8192];
                    let mut used = 0;
                    let deadline = Instant::now() + Duration::from_secs(2);
                    while Instant::now() < deadline {
                        let Ok(n) = stream.read(&mut buf[used..]) else {
                            break;
                        };
                        if n == 0 {
                            break;
                        }
                        used += n;
                        if let Some(end) = buf[..used].windows(4).position(|w| w == b"\r\n\r\n") {
                            if GENERATION.load(SeqCst) != id || Instant::now() >= until {
                                break;
                            }
                            if let Ok(headers) = std::str::from_utf8(&buf[..end]) {
                                respond(&app, &mut stream, headers, &host, &token);
                            }
                            break;
                        }
                    }
                }
                _ => std::thread::sleep(Duration::from_millis(40)),
            }
        }
    });
    Ok(json!(url))
}

fn header<'a>(req: &'a str, name: &str) -> Option<&'a str> {
    let mut values = req
        .lines()
        .skip(1)
        .filter_map(|s| s.split_once(':'))
        .filter(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.trim());
    let first = values.next()?;
    values.next().is_none().then_some(first)
}
fn allowed(req: &str, host: &str, token: &str) -> bool {
    req.lines().next() == Some("POST /status HTTP/1.1")
        && header(req, "Host") == Some(host)
        && header(req, "Origin") == Some(format!("http://{host}").as_str())
        && header(req, "Authorization") == Some(format!("Bearer {token}").as_str())
}
fn snapshot(app: &Arc<App>) -> Value {
    let transfers: Vec<_> = app
        .downloads()
        .iter()
        .filter(|t| t["id"].as_str().is_some_and(|id| id.starts_with("steam-")))
        .map(|t| json!({"name":t["name"],"phase":t["phase"],"done":t["done"],"total":t["total"]}))
        .collect();
    let sessions = app.launcher().list();
    let active = app
        .pc()
        .current()
        .map(|(id, _)| id)
        .or_else(|| app.launcher().active());
    let reading = app.overlay.view(app)["reading"].clone();
    let data = app.data.lock();
    let games: Vec<_> = data
        .library
        .data
        .games
        .iter()
        .map(|g| {
            let meta = data.meta.data.get(&g.id);
            let title = meta
                .filter(|m| m["found"] == true)
                .and_then(|m| m["title"].as_str())
                .unwrap_or(&g.name);
            let platform = crate::emulators::system(&g.system)
                .map(|s| s.name)
                .or_else(|| {
                    crate::stores::STORES
                        .iter()
                        .find(|s| s.id == g.system)
                        .map(|s| s.name)
                })
                .unwrap_or(&g.system);
            let session = sessions.iter().find(|s| s.game_id == g.id);
            json!({"title":title,"platform":platform,"state":session.map(|s|s.state),
            "active":active.as_ref()==Some(&g.id),"playedMs":session.map(|s|s.played_ms)})
        })
        .collect();
    json!({"games":games,"downloads":transfers,"reading":reading})
}

fn respond(app: &Arc<App>, stream: &mut TcpStream, req: &str, host: &str, token: &str) {
    let line = req.lines().next().unwrap_or("");
    let (status, mime, body) = if line == "GET / HTTP/1.1" && header(req, "Host") == Some(host) {
        (
            "200 OK",
            "text/html",
            include_str!("phone.html").to_string(),
        )
    } else if allowed(req, host, token) {
        *LAST_VIEW.lock() = Some(Instant::now());
        ("200 OK", "application/json", snapshot(app).to_string())
    } else {
        ("403 Forbidden", "text/plain", String::new())
    };
    let _=write!(stream,"HTTP/1.1 {status}\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'\r\nContent-Type: {mime}; charset=utf-8\r\nContent-Length: {}\r\n\r\n{body}",body.len());
}

#[test]
fn dashboard_requires_exact_origin_host_and_single_token() {
    let r = "POST /status HTTP/1.1\r\nHost: tv\r\nOrigin: http://tv\r\nAuthorization: Bearer abc";
    assert!(allowed(r, "tv", "abc"));
    assert!(!allowed(&r.replace("/status", "/remote"), "tv", "abc"));
    assert!(!allowed(r, "tv", "def"));
    assert!(!allowed(
        &r.replace("http://tv", "http://elsewhere"),
        "tv",
        "abc"
    ));
    assert!(!allowed(
        &format!("{r}\r\nAuthorization: Bearer abc"),
        "tv",
        "abc"
    ));
}
