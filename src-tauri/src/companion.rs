//! Opt-in LAN remote. Never expose the Tauri command dispatcher or serialize app config.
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

static GENERATION: AtomicU64 = AtomicU64::new(0);

pub fn pair(app: &Arc<App>, start: bool) -> Result<Value> {
    let id = GENERATION.fetch_add(1, SeqCst) + 1;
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
    header(req, "Host") == Some(host)
        && header(req, "Origin") == Some(format!("http://{host}").as_str())
        && header(req, "Authorization") == Some(format!("Bearer {token}").as_str())
}
fn respond(app: &Arc<App>, stream: &mut TcpStream, req: &str, host: &str, token: &str) {
    let line = req.lines().next().unwrap_or("");
    let (status, mime, body) = if line == "GET / HTTP/1.1" && header(req, "Host") == Some(host) {
        (
            "200 OK",
            "text/html",
            include_str!("phone.html").to_string(),
        )
    } else if line == "POST /remote HTTP/1.1" && allowed(req, host, token) {
        let key = header(req, "X-Button").unwrap_or("");
        let result = match key {
            "status" => {
                let titles: Vec<_> = app
                    .data
                    .lock()
                    .library
                    .data
                    .games
                    .iter()
                    .map(|g| json!({"title":g.name,"id":g.id,"system":g.system}))
                    .collect();
                let downloads: Vec<_> = app
                    .downloads()
                    .iter()
                    .map(|d| json!([d["name"], d["phase"]]))
                    .collect();
                json!({"titles":titles,"downloads":downloads,"reading":app.overlay.view(app)["reading"]})
            }
            "details" if app.on_screen() => {
                let id = header(req, "X-Game").unwrap_or("");
                if !id.is_empty() && app.data.lock().game(id).is_some() {
                    app.send("remote", json!({"key":"details","text":id}));
                }
                Value::Null
            }
            "guide" => {
                app.guide_action("toggle");
                Value::Null
            }
            "up" | "down" | "left" | "right" | "confirm" | "back" | "options" | "menu"
            | "search" | "power" | "text"
                if app.on_screen() =>
            {
                app.send("remote",json!({"key":key,"text":header(req,"X-Search").unwrap_or("").chars().take(400).collect::<String>()}));
                Value::Null
            }
            _ => Value::Null,
        };
        ("200 OK", "application/json", result.to_string())
    } else {
        ("403 Forbidden", "text/plain", String::new())
    };
    let _=write!(stream,"HTTP/1.1 {status}\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'\r\nContent-Type: {mime}; charset=utf-8\r\nContent-Length: {}\r\n\r\n{body}",body.len());
}

#[test]
fn remote_requires_exact_origin_host_and_single_token() {
    let r = "POST /remote HTTP/1.1\r\nHost: tv\r\nOrigin: http://tv\r\nAuthorization: Bearer abc";
    assert!(allowed(r, "tv", "abc"));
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
