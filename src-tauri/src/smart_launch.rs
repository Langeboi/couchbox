//! How a PC game is started: launcher skipping, Steam flags, display and mouse choices.
use crate::scanner::Game;
use crate::stores::launch_url;
use crate::util::Result;
use serde_json::Value;

/// Only games with a known Steam launch flag get an automatic shortcut.
/// The client always handles ownership, updates and first-run prompts.
pub fn shortcut_for(game: &Game) -> Option<&'static str> {
    match (game.system.as_str(), game.app_id.as_deref()?) {
        ("steam", "1091500") => Some("--launcher-skip"), // Cyberpunk 2077
        ("steam", "292030") => Some("--launcher-skip"),  // The Witcher 3 (REDlauncher)
        ("steam", "1086940") => Some("--skip-launcher"), // Baldur's Gate 3 (Larian launcher)
        _ => None,
    }
}

/// Plain flags and simple values only. No shell, paths, protocol delimiters,
/// client commands, percent escapes or executable substitution.
pub fn steam_arguments(value: &Value) -> Result<String> {
    let invalid = "Start with - or + and use letters, numbers, spaces, dots, underscores or = (200 characters max).";
    let text = value.as_str().ok_or(invalid)?;
    let allowed = |c: char| c.is_ascii_alphanumeric() || " ._+=-".contains(c);
    let trimmed = text.trim();
    if text.len() > 200 || !text.chars().all(allowed) || !(trimmed.is_empty() || trimmed.starts_with(['-', '+'])) {
        return Err(invalid.into());
    }
    Ok(trimmed.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// Which screen the game was asked to use.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Output {
    /// Leave it to the game.
    Game,
    Couchbox,
    Display(i64),
}

#[derive(Debug, PartialEq)]
pub struct Plan {
    pub url: String,
    pub show: bool,
    pub mouse: bool,
    pub borderless: bool,
    pub output: Output,
}

pub fn launch_plan(game: &Game, settings: &Value) -> Result<Plan> {
    let mut url = launch_url(game)?;
    let show = settings["launcherMode"] == "show";
    if game.system == "steam" {
        let mut args = match &settings["steamArgs"] {
            Value::Null => String::new(),
            v => steam_arguments(v)?,
        };
        if let Some(skip) = shortcut_for(game).filter(|_| !show) {
            if !args.split(' ').any(|a| a == skip) {
                args = format!("{skip} {args}").trim().into();
            }
        }
        if !args.is_empty() {
            let encoded = args.replace(' ', "%20").replace('+', "%2B").replace('=', "%3D");
            url = format!("steam://run/{}//{encoded}/", game.app_id.as_deref().unwrap_or_default());
        }
    }
    Ok(Plan {
        url,
        show,
        mouse: settings["launcherMouse"] != false,
        borderless: settings["borderless"] == true,
        output: match &settings["pcDisplay"] {
            Value::String(s) if s == "couchbox" => Output::Couchbox,
            Value::Number(n) => n.as_i64().map(Output::Display).unwrap_or(Output::Game),
            _ => Output::Game,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn game(system: &str, id: &str) -> Game {
        Game { system: system.into(), app_id: Some(id.into()), file: "C:\\Games\\Test Game".into(), ..Default::default() }
    }
    fn url(g: &Game, settings: Value) -> String {
        launch_plan(g, &settings).unwrap().url
    }

    #[test]
    fn known_flags_are_steam_specific_optional_and_never_duplicated() {
        let g = game("steam", "1091500");
        assert_eq!(url(&g, json!(null)), "steam://run/1091500//--launcher-skip/");
        assert_eq!(url(&g, json!({ "launcherMode": "show" })), "steam://rungameid/1091500");
        assert_eq!(url(&game("steam", "292030"), json!({})), "steam://run/292030//--launcher-skip/");
        assert_eq!(url(&game("steam", "1086940"), json!({})), "steam://run/1086940//--skip-launcher/");
        assert_eq!(url(&g, json!({ "steamArgs": "--launcher-skip -width  2560" })), "steam://run/1091500//--launcher-skip%20-width%202560/");
        assert_eq!(url(&g, json!({ "steamArgs": "-a=b +c" })), "steam://run/1091500//--launcher-skip%20-a%3Db%20%2Bc/");
        assert_eq!(url(&game("steam", "20"), json!({})), "steam://rungameid/20");
        for system in ["ea", "epic"] {
            let g = game(system, "1091500");
            assert_eq!(url(&g, json!({ "steamArgs": "-windowed" })), launch_url(&g).unwrap());
        }
    }

    #[test]
    fn rejects_anything_but_simple_flags() {
        let long = "-".repeat(201);
        for args in ["%command%", "file.exe", "-a\nb", "-a?b", "-a;run", "-a&b", "--a%2fb", "-foo/bar", "-a|b", "-x\\foo", &long] {
            assert!(steam_arguments(&json!(args)).is_err(), "{args}");
        }
        assert!(steam_arguments(&json!(null)).is_err() && steam_arguments(&json!([])).is_err());
        assert_eq!(steam_arguments(&json!("  -Language=en   +fps_max 120  ")).unwrap(), "-Language=en +fps_max 120");
        assert_eq!(steam_arguments(&json!("")).unwrap(), "");
        assert!(launch_plan(&game("steam", "12?arg"), &json!({ "steamArgs": "-ok" })).is_err());
    }

    #[test]
    fn per_game_choices_reach_the_plan() {
        let p = launch_plan(&game("steam", "1"), &json!({ "launcherMode": "show", "launcherMouse": false, "pcDisplay": 7, "borderless": true })).unwrap();
        assert_eq!((p.show, p.mouse, p.borderless, p.output), (true, false, true, Output::Display(7)));
        let p = launch_plan(&game("steam", "1"), &json!({ "pcDisplay": "couchbox" })).unwrap();
        assert_eq!((p.show, p.mouse, p.borderless, p.output), (false, true, false, Output::Couchbox));
    }
}
