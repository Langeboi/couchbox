//! What the page can ask for. One entry point, `call`, mirrors `CouchboxApi` in src/lib/types.ts.
use crate::app::{background, open, start_at_sign_in, App};
use crate::smart_launch::steam_arguments;
use crate::util::{err, Result};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

/// Runs away from the window's thread, so slow drives or a NAS never freeze the page.
#[tauri::command]
pub async fn call(app: tauri::State<'_, Arc<App>>, method: String, args: Vec<Value>) -> std::result::Result<Value, String> {
    let app = app.inner().clone();
    tauri::async_runtime::spawn_blocking(move || run(&app, &method, &args)).await.map_err(err)?
}

fn run(app: &Arc<App>, method: &str, args: &[Value]) -> Result<Value> {
    let arg = |i: usize| args.get(i).unwrap_or(&Value::Null);
    let text = |i: usize| arg(i).as_str().unwrap_or_default();
    Ok(match method {
        "state" => {
            app.page_ready();
            app.state()
        }
        "rescan" => app.rescan(false),
        "downloads" => json!(app.downloads()),
        "queue" => {
            if text(0) == "steam" { open("steam://open/downloads")? } else { app.control_queue(text(0), text(1)) }
            Value::Null
        }
        "pair" => crate::companion::pair(app, arg(0) == true)?,
        "mods" => app.mods(text(0),text(1))?,
        "pressure" => app.launcher().pressure(),
        "bluetooth" => { open("ms-settings:bluetooth")?; Value::Null },
        "audio" => audio(text(0)),
        "guide" => {
            if ["toggle", "home", "close", "back", "assist", "play"].contains(&text(0)) {
                app.guide_action(text(0));
            }
            Value::Null
        }
        "updates" => updates(app, text(0))?,
        "fetchAllMetadata" => app.fetch_all_metadata(arg(0) == true),
        "fetchMetadata" => {
            let game = app.data.lock().game(text(0));
            let Some(game) = game else { return Ok(Value::Null) };
            app.fetch_metadata(&game, true)?;
            app.game_view(&game.id)
        }
        "saveConfig" => save_config(app, arg(0))?,
        "saveGameSettings" => save_game_settings(app, text(0), arg(1))?,
        "launch" => app.launch(text(0)),
        "suspendGame" => {
            app.launcher().suspend(text(0));
            Value::Null
        }
        "resumeGame" => app.launcher().resume(text(0)).into(),
        "closeGame" => {
            app.launcher().close(text(0));
            Value::Null
        }
        "displayModes" => json!(app.launcher().display_modes()),
        "power" => {
            power(app, text(0));
            Value::Null
        }
        "createProfile" => {
            let (profile, was_managed) = {
                let mut data = app.data.lock();
                let managed = data.managed_saves();
                (data.profiles.create(text(0)), managed)
            };
            if !was_managed {
                app.link_saves(); // Second profile: start keeping saves per profile.
            }
            app.sync_nas_soon();
            json!({ "profile": profile, "state": app.state() })
        }
        "updateProfile" => {
            app.data.lock().profiles.update(text(0), arg(1));
            app.state()
        }
        "removeProfile" => {
            app.data.lock().profiles.remove(text(0))?;
            app.state()
        }
        "switchProfile" => switch_profile(app, text(0), arg(1) == true)?,
        "overlayView" => app.overlay.view(app),
        "overlaySize" => {
            app.overlay.set_size(arg(0), arg(1));
            Value::Null
        }
        "allowFrameTiming" => app.overlay.allow()?.into(),
        "syncNas" => json!(app.sync_nas()),
        "minimize" => {
            app.minimize();
            Value::Null
        }
        _ => return Err(format!("Unknown request {method}")),
    })
}

fn audio(action: &str) -> Value {
    #[cfg(windows)]
    return json!(crate::win::audio::command(action));
    #[cfg(not(windows))]
    {
        let _ = action;
        Value::Null
    }
}

fn updates(app: &Arc<App>, action: &str) -> Result<Value> {
    Ok(match action {
        "check" => json!(app.updates.check()),
        "install" => {
            // Shows its progress, then opens the new version. The page's settings stay as they are.
            let started = app.updates.install(app.busy(), |file| {
                std::process::Command::new(file).args(["/P", "/UPDATE", "/R"]).spawn().map(|_| ()).map_err(err)
            })?;
            if started {
                app.quit();
            }
            json!(app.updates.status())
        }
        _ => json!(app.updates.status()),
    })
}

fn save_config(app: &Arc<App>, patch: &Value) -> Result<Value> {
    let patch = patch.as_object().ok_or("Invalid settings")?;
    if let Some(id) = patch.get("displayId") {
        app.select_screen(id.as_i64())?;
        return Ok(app.state());
    }
    if patch.contains_key("separateSaves") || patch.contains_key("nas") {
        saves_can_move(app)?;
    }
    let (was_managed, managed) = {
        let mut data = app.data.lock();
        let before = data.managed_saves();
        for (key, value) in patch {
            data.config.data.0.insert(key.clone(), value.clone());
        }
        data.config.save();
        (before, data.managed_saves())
    };
    if managed {
        app.link_saves();
    } else if was_managed {
        app.unlink_saves();
    }
    if patch.contains_key("nas") {
        app.sync_nas_soon();
    }
    if patch.get("autoUpdate") == Some(&json!(true)) {
        background(app, Duration::ZERO, |app| {
            app.updates.check();
        });
    }
    if patch.contains_key("igdb") || patch.contains_key("autoMetadata") {
        app.auto_metadata();
    }
    if let Some(on) = patch.get("startOnLogin") {
        start_at_sign_in(on == true);
    }
    app.set_hold_time();
    Ok(app.state())
}

/// A port that is still open keeps writing to the folder it started with.
fn saves_can_move(app: &App) -> Result<()> {
    app.open_port().map_or(Ok(()), |name| Err(format!("Quit {name} first. It is still running.")))
}

fn save_game_settings(app: &Arc<App>, id: &str, settings: &Value) -> Result<Value> {
    let mut settings = settings.as_object().ok_or("Invalid settings")?.clone();
    if let Some(args) = settings.get_mut("steamArgs") {
        *args = steam_arguments(args)?.into();
    }
    let favorite = settings.remove("favorite");
    {
        let mut data = app.data.lock();
        if let Some(favorite) = favorite {
            let profile = data.profiles.current();
            profile.data.favorites.retain(|f| f != id);
            if favorite == true {
                profile.data.favorites.push(id.into());
            }
            profile.save();
        }
        if !settings.is_empty() {
            let mut saved = data.config.data.game(id).as_object().cloned().unwrap_or_default();
            saved.extend(settings);
            if let Some(all) = data.config.data.0.get_mut("gameSettings").and_then(Value::as_object_mut) {
                all.insert(id.into(), saved.into());
            }
            data.config.save();
        }
    }
    Ok(app.game_view(id))
}

fn switch_profile(app: &Arc<App>, id: &str, close_games: bool) -> Result<Value> {
    if id != app.data.lock().profiles.active_id() {
        saves_can_move(app)?;
        let open = app.launcher().list().len();
        if open > 0 {
            if !close_games {
                return Ok(json!({ "ok": false, "needsClose": open }));
            }
            app.launcher().close_all();
        }
        {
            let mut data = app.data.lock();
            data.profiles.set_active(id)?;
            data.profiles.flush();
        }
        app.link_saves();
        app.sync_nas_soon();
    }
    Ok(json!({ "ok": true, "state": app.state() }))
}

fn power(app: &Arc<App>, action: &str) {
    match action {
        #[cfg(windows)]
        "sleep" | "hibernate" => {
            let recent = app.launcher().list().into_iter().filter(|s|s.suspended_at.is_some()).max_by_key(|s|s.suspended_at);
            let resume = app.data.lock().config.data.is_true(&["wakeResume"]);
            if crate::win::system::sleep(action == "hibernate") && resume {
                if let Some(session) = recent {
                    if app.launcher().list().iter().any(|s|s.game_id == session.game_id && s.started_at == session.started_at) {
                        app.launch(&session.game_id);
                    }
                }
            }
        },
        "restart" | "shutdown" => {
            // Close suspended games properly first so emulators save their resume state, then back up to the NAS.
            app.launcher().close_all();
            app.sync_nas();
            app.data.lock().flush();
            #[cfg(windows)]
            crate::win::system::shut_down(action == "restart");
        }
        "desktop" => {
            #[cfg(windows)]
            crate::win::system::ensure_desktop();
            app.quit();
        }
        _ => {}
    }
}
