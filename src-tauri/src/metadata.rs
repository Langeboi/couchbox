//! Game info from IGDB (free with a Twitch developer account).
//! Results and images are cached on disk so lookups happen once per game.
use crate::store::Igdb;
use crate::util::{err, now_ms, Result};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::{Duration, Instant};

/// The network, so tests can run without one.
pub trait Web: Send + Sync {
    fn post(&self, url: &str, headers: &[(&str, &str)], body: &str) -> Result<Value>;
    fn get(&self, url: &str) -> Result<Vec<u8>>;
}

#[derive(Default)]
struct Session {
    client: Option<Igdb>,
    token: String,
    expires: i64,
    next_query: Option<Instant>,
}

pub struct Metadata {
    pub media_dir: PathBuf,
    web: Box<dyn Web>,
    /// Held for a whole lookup, which keeps lookups one at a time.
    session: Mutex<Session>,
}

const FIELDS: &str = "fields name,summary,storyline,total_rating,total_rating_count,first_release_date,genres.name,cover.image_id,artworks.image_id,screenshots.image_id,involved_companies.company.name,involved_companies.developer,game_modes.name;";

impl Metadata {
    pub fn new(media_dir: PathBuf, web: Box<dyn Web>) -> Self {
        let _ = std::fs::create_dir_all(&media_dir);
        Self { media_dir, web, session: Mutex::default() }
    }

    fn query(&self, s: &mut Session, igdb: &Igdb, body: &str) -> Result<Vec<Value>> {
        if s.client.as_ref() != Some(igdb) || now_ms() >= s.expires {
            let form = format!("client_id={}&client_secret={}&grant_type=client_credentials", encode(&igdb.client_id), encode(&igdb.client_secret));
            let auth = self
                .web
                .post("https://id.twitch.tv/oauth2/token", &[("Content-Type", "application/x-www-form-urlencoded")], &form)
                .map_err(|e| format!("Twitch auth failed ({e})"))?;
            s.token = auth["access_token"].as_str().ok_or("Twitch auth failed")?.into();
            s.expires = now_ms() + (auth["expires_in"].as_i64().unwrap_or(0) - 60) * 1000;
            s.client = Some(igdb.clone());
        }
        // IGDB allows four requests per second, and the fallback search counts too.
        if let Some(wait) = s.next_query.and_then(|t| t.checked_duration_since(Instant::now())) {
            std::thread::sleep(wait);
        }
        s.next_query = Some(Instant::now() + Duration::from_millis(300));
        let bearer = format!("Bearer {}", s.token);
        let headers = [("Client-ID", igdb.client_id.as_str()), ("Authorization", &bearer), ("Content-Type", "text/plain")];
        let found = self.web.post("https://api.igdb.com/v4/games", &headers, body).map_err(|e| format!("IGDB query failed ({e})"))?;
        Ok(found.as_array().cloned().unwrap_or_default())
    }

    fn download(&self, size: &str, image: &str, file: &str) -> Option<String> {
        if !image.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            return None;
        }
        let data = self.web.get(&format!("https://images.igdb.com/igdb/image/upload/t_{size}/{image}.jpg")).ok()?;
        std::fs::write(self.media_dir.join(file), data).ok()?;
        Some(file.into())
    }

    /// Looks a game up. The caller stores the result.
    pub fn fetch(&self, id: &str, name: &str, platform: u32, igdb: &Igdb) -> Result<Value> {
        let mut s = self.session.lock();
        let q = name.replace(['"', '\\'], "");
        let mut results = self.query(&mut s, igdb, &format!("search \"{q}\"; {FIELDS} where platforms = ({platform}); limit 5;"))?;
        if results.is_empty() {
            results = self.query(&mut s, igdb, &format!("search \"{q}\"; {FIELDS} limit 5;"))?;
        }
        let Some(hit) = results.first() else { return Ok(json!({ "found": false, "fetchedAt": now_ms() })) };
        let list = |key: &str| -> Vec<&str> { hit[key].as_array().into_iter().flatten().filter_map(|v| v["name"].as_str()).collect() };
        let image = |v: &Value| v["image_id"].as_str().map(String::from);
        let cover = image(&hit["cover"]).and_then(|i| self.download("cover_big_2x", &i, &format!("{id}-cover.jpg")));
        let hero = image(&hit["artworks"][0]).or_else(|| image(&hit["screenshots"][0])).and_then(|i| {
            let file = format!("{id}-hero.jpg");
            self.download("1080p_2x", &i, &file).or_else(|| self.download("1080p", &i, &file))
        });
        let text = |key: &str| hit[key].as_str().filter(|s| !s.is_empty());
        let developer = hit["involved_companies"].as_array().into_iter().flatten().find(|c| c["developer"] == true);
        Ok(json!({
            "found": true,
            "igdbId": hit["id"],
            "title": text("name").unwrap_or(name),
            "description": text("summary").or(text("storyline")).unwrap_or_default(),
            "rating": hit["total_rating"].as_f64().filter(|r| *r > 0.0).map(|r| r.round() as i64),
            "ratingCount": hit["total_rating_count"].as_i64().unwrap_or(0),
            "year": hit["first_release_date"].as_i64().map(year),
            "genres": list("genres"),
            "modes": list("game_modes"),
            "developer": developer.map(|c| &c["company"]["name"]),
            "cover": cover,
            "hero": hero,
            "fetchedAt": now_ms(),
        }))
    }
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { char::from(b).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// The UTC year of a Unix time in seconds.
fn year(secs: i64) -> i64 {
    let days = secs.div_euclid(86400);
    let mut y = 1970 + days * 400 / 146_097;
    let start = |y: i64| {
        let p = y - 1;
        (y - 1970) * 365 + (p.div_euclid(4) - p.div_euclid(100) + p.div_euclid(400)) - 477
    };
    while start(y + 1) <= days {
        y += 1;
    }
    while start(y) > days {
        y -= 1;
    }
    y
}

pub struct Http(ureq::Agent);

impl Http {
    pub fn new() -> Self {
        Self(agent(Duration::from_secs(60)))
    }
}

pub fn agent(timeout: Duration) -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    // Windows' own TLS and certificates, so there's no second copy to ship or update.
    let provider = if cfg!(windows) { TlsProvider::NativeTls } else { TlsProvider::Rustls };
    let tls = TlsConfig::builder().provider(provider).root_certs(RootCerts::PlatformVerifier).build();
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .user_agent(concat!("Couchbox/", env!("CARGO_PKG_VERSION")))
        .tls_config(tls)
        .build()
        .into()
}

impl Web for Http {
    fn post(&self, url: &str, headers: &[(&str, &str)], body: &str) -> Result<Value> {
        let request = headers.iter().fold(self.0.post(url), |r, (k, v)| r.header(*k, *v));
        request.send(body).map_err(err)?.body_mut().read_json().map_err(err)
    }
    fn get(&self, url: &str) -> Result<Vec<u8>> {
        self.0.get(url).call().map_err(err)?.body_mut().with_config().limit(50_000_000).read_to_vec().map_err(err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[derive(Default)]
    struct Fake {
        log: Arc<Mutex<Vec<String>>>,
        answers: Mutex<Vec<Value>>,
        fail: &'static str,
    }

    impl Web for Fake {
        fn post(&self, url: &str, _: &[(&str, &str)], body: &str) -> Result<Value> {
            if url.contains("twitch") {
                return Ok(json!({ "access_token": "t", "expires_in": 5000 }));
            }
            self.log.lock().push(body.into());
            Ok(self.answers.lock().remove(0))
        }
        fn get(&self, url: &str) -> Result<Vec<u8>> {
            self.log.lock().push(url.split('/').nth_back(1).unwrap().into());
            if !self.fail.is_empty() && url.contains(self.fail) { Err("404".into()) } else { Ok(vec![1]) }
        }
    }

    fn igdb() -> Igdb {
        Igdb { client_id: "a".into(), client_secret: "b".into() }
    }

    #[test]
    fn backgrounds_ask_for_double_resolution_then_fall_back() {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake { fail: "1080p_2x", ..Default::default() };
        fake.answers.lock().push(json!([{ "id": 1, "name": "Ridge", "total_rating": 81.6, "first_release_date": 1262304000, "artworks": [{ "image_id": "backdrop" }],
            "involved_companies": [{ "developer": false, "company": { "name": "Pub" } }, { "developer": true, "company": { "name": "Dev" } }] }]));
        let log = fake.log.clone();
        let m = Metadata::new(dir.path().join("media"), Box::new(fake)).fetch("rom", "Ridge", 8, &igdb()).unwrap();
        assert_eq!((&m["hero"], &m["rating"], &m["year"], &m["developer"]), (&json!("rom-hero.jpg"), &json!(82), &json!(2010), &json!("Dev")));
        assert_eq!(m["cover"], Value::Null);
        assert_eq!(log.lock()[1..], ["t_1080p_2x", "t_1080p"]);
        assert!(dir.path().join("media/rom-hero.jpg").exists());
    }

    #[test]
    fn searches_every_platform_before_giving_up() {
        let dir = tempfile::tempdir().unwrap();
        let fake = Fake::default();
        fake.answers.lock().extend([json!([]), json!([])]);
        let log = fake.log.clone();
        let m = Metadata::new(dir.path().into(), Box::new(fake)).fetch("rom", "A \"quoted\" name", 8, &igdb()).unwrap();
        assert_eq!(m["found"], false);
        assert!(log.lock()[0].starts_with("search \"A quoted name\";") && log.lock()[0].contains("platforms = (8)"));
        assert!(!log.lock()[1].contains("platforms = ("));
    }

    #[test]
    fn years_are_utc() {
        assert_eq!([year(0), year(-1), year(946_684_799), year(946_684_800), year(1_709_164_800), year(1_798_761_599)], [1970, 1969, 1999, 2000, 2024, 2026]);
    }
}
