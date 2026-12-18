mod audio;
mod autostart;
mod desktop;
mod media;
mod net;
mod shell;
mod store;
mod system;
mod taskbar;
mod trayicons;
mod util;
mod win;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::{PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY};

use util::{publish, CACHE};

struct Backend {
    audio: Mutex<Sender<audio::Cmd>>,
    media: Mutex<Sender<media::Cmd>>,
}

static GAME: AtomicBool = AtomicBool::new(false);
static PAUSED: AtomicBool = AtomicBool::new(false);

/// A full-screen app is up and game mode is on: poll less.
pub fn game_active() -> bool {
    GAME.load(Ordering::Relaxed)
}

fn setting(app: &AppHandle, key: &str, field: &str) -> Value {
    app.state::<store::Store>().get(key).get(field).cloned().unwrap_or(Value::Null)
}

/// The two devices the hotkey toggles between (empty = cycle all).
pub fn hotkey_pair(app: &AppHandle) -> Vec<String> {
    setting(app, "settings", "hotkeyPair")
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str().filter(|s| !s.is_empty()).map(String::from)).collect())
        .unwrap_or_default()
}

fn arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Value::Null)).map_err(|e| format!("{key}: {e}"))
}

/// Single entry point for the page. The typed surface lives in `src/backend/`.
#[tauri::command]
async fn call(
    app: AppHandle,
    window: WebviewWindow,
    backend: State<'_, Backend>,
    store: State<'_, store::Store>,
    name: String,
    args: Value,
) -> Result<Value, String> {
    let audio = |c| backend.audio.lock().unwrap().send(c).map_err(|e| e.to_string());
    let media = |c| backend.media.lock().unwrap().send(c).map_err(|e| e.to_string());
    let ok = |_| Value::Null;
    match name.as_str() {
        "state" => {
            let topic: String = arg(&args, "topic")?;
            Ok(CACHE.lock().unwrap().get(&topic).cloned().unwrap_or(Value::Null))
        }
        "monitors" => Ok(json!(win::monitors(&app))),
        "store_get" => Ok(store.get(&arg::<String>(&args, "key")?)),
        "store_set" => store.set(&app, &arg::<String>(&args, "key")?, arg(&args, "value")?).map(ok),
        "region" => {
            let shapes: Option<Vec<win::Shape>> = arg(&args, "shapes")?;
            let scale = window.scale_factor().map_err(|e| e.to_string())?;
            if let Some(h) = win::hwnd_of(&window) {
                win::set_region(h, shapes.as_deref(), scale);
            }
            Ok(Value::Null)
        }
        "input_focus" => {
            win::set_input_focus(&window, arg(&args, "on")?);
            Ok(Value::Null)
        }
        "set_output" => {
            let (tx, rx) = channel();
            audio(audio::Cmd::SetDefault(arg(&args, "id")?, tx))?;
            rx.recv_timeout(Duration::from_secs(3)).map_err(|_| "Timed out".to_string())?.map(ok)
        }
        "volume" => audio(audio::Cmd::Volume(arg(&args, "value")?)).map(ok),
        "mute" => audio(audio::Cmd::Mute(arg(&args, "muted")?)).map(ok),
        "mic_mute" => audio(audio::Cmd::MicMute(arg(&args, "muted")?)).map(ok),
        "app_volume" => audio(audio::Cmd::SessionVolume(arg(&args, "pid")?, arg(&args, "value")?)).map(ok),
        "app_mute" => audio(audio::Cmd::SessionMute(arg(&args, "pid")?, arg(&args, "muted")?)).map(ok),
        "media" => {
            let value: f64 = arg::<Option<f64>>(&args, "value")?.unwrap_or(0.0);
            media(match arg::<String>(&args, "action")?.as_str() {
                "toggle" => media::Cmd::Toggle,
                "next" => media::Cmd::Next,
                "prev" => media::Cmd::Prev,
                "seek" => media::Cmd::Seek(value),
                "shuffle" => media::Cmd::Shuffle(value != 0.0),
                "repeat" => media::Cmd::Repeat(value as u8),
                _ => return Err("Unknown media action".into()),
            })
            .map(ok)
        }
        "processes" => Ok(json!(system::top_processes())),
        "cycle_output" => audio(audio::Cmd::Cycle).map(ok),
        "recycle_count" => Ok(json!(shell::recycle_count())),
        "open" => shell::open(&arg::<String>(&args, "target")?).map(ok),
        "reveal" => shell::reveal(&arg::<String>(&args, "path")?).map(ok),
        "path_info" => {
            let paths: Vec<String> = arg(&args, "paths")?;
            Ok(json!(paths.iter().map(|p| shell::path_info(p)).collect::<Vec<_>>()))
        }
        "icon" => Ok(json!(shell::icon(&arg::<String>(&args, "path")?))),
        "desktop_items" => Ok(json!(shell::desktop_items())),
        "desktop_synced" => {
            desktop::synced();
            Ok(Value::Null)
        }
        "list_dir" => Ok(json!(shell::list_dir(&arg::<String>(&args, "path")?))),
        "search" => Ok(json!(shell::search(&arg::<String>(&args, "query")?))),
        "clip" => {
            let list = shell::clip_edit(arg(&args, "id")?, &arg::<String>(&args, "action")?)?;
            publish(&app, "clipboard", &list);
            Ok(Value::Null)
        }
        "refresh_devices" => {
            DEVICES_WANTED.store(true, Ordering::Relaxed);
            Ok(Value::Null)
        }
        "tray_icons" => Ok(serde_json::to_value(trayicons::list()).map_err(|e| e.to_string())?),
        "tray_click" => {
            trayicons::click(arg(&args, "hwnd")?, arg(&args, "uid")?, &arg::<String>(&args, "action")?)?;
            Ok(Value::Null)
        }
        "close_windows" => {
            shell::close_windows(&arg::<Vec<isize>>(&args, "hwnds")?);
            Ok(Value::Null)
        }
        "focus_app" => {
            shell::focus_window(arg(&args, "hwnd")?);
            Ok(Value::Null)
        }
        "start_menu" => {
            shell::press_start();
            Ok(Value::Null)
        }
        "wallpaper" => Ok(json!(shell::wallpaper(arg(&args, "x")?, arg(&args, "y")?))),
        "settings" => open_settings(&app, arg::<Option<String>>(&args, "page")?).map(ok),
        "wizard" => open_wizard(&app).map(ok),
        "close_wizard" => {
            if let Some(w) = app.get_webview_window("wizard") {
                let _ = w.close();
            }
            Ok(Value::Null)
        }
        "taskbar" => {
            let cfg: Vec<taskbar::MonitorCfg> = arg(&args, "monitors")?;
            Ok(json!(taskbar::apply(cfg)))
        }
        "docks" => {
            // monitor indexes that should have a dock window
            let wanted: Vec<usize> = arg(&args, "monitors")?;
            for m in win::monitors(&app) {
                let label = win::label(win::Kind::Dock, m.index);
                if wanted.contains(&m.index) {
                    win::create(&app, win::Kind::Dock, &m).map_err(|e| e.to_string())?;
                } else if let Some(w) = app.get_webview_window(&label) {
                    let _ = w.destroy();
                }
            }
            Ok(Value::Null)
        }
        "quit" => {
            app.exit(0);
            Ok(Value::Null)
        }
        _ => Err(format!("Unknown command {name}")),
    }
}

fn open_settings(app: &AppHandle, page: Option<String>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.unminimize();
        let _ = w.set_focus();
        if let Some(p) = page {
            let _ = w.emit_to("settings", "page", p);
        }
        return Ok(());
    }
    if let Some(p) = &page {
        publish(app, "page", p);
    }
    WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("index.html".into()))
        .title("Brim settings")
        .inner_size(980.0, 680.0)
        .min_inner_size(760.0, 520.0)
        .center()
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn open_wizard(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("wizard") {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(app, "wizard", WebviewUrl::App("index.html".into()))
        .title("Set up Brim")
        .inner_size(880.0, 600.0)
        .resizable(false)
        .maximizable(false)
        .center()
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn set_theme(app: &AppHandle, theme: &str) {
    let store = app.state::<store::Store>();
    let mut settings = store.get("settings");
    if !settings.is_object() {
        settings = json!({});
    }
    settings["theme"] = json!(theme);
    if let Err(e) = store.set(app, "settings", settings) {
        eprintln!("[theme] {e}");
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let theme = Submenu::with_items(app, "Theme", true, &[
        &item("theme-oled", "OLED Black")?,
        &item("theme-liquid", "Liquid Glass")?,
        &item("theme-slate", "Slate")?,
    ])?;
    let menu = Menu::with_items(
        app,
        &[
            &theme,
            &item("settings", "Open settings")?,
            &item("edit", "Edit widgets")?,
            &item("tidy", "Tidy desktop icons")?,
            &item("taskbar", "Restore Windows taskbar")?,
            &item("pause", "Pause Brim")?,
            &item("quit", "Quit")?,
        ],
    )?;
    TrayIconBuilder::with_id("brim")
        .icon(app.default_window_icon().cloned().expect("bundled icon"))
        .tooltip("Brim")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, e| match e.id.as_ref() {
            "settings" => {
                let _ = open_settings(app, None);
            }
            id if id.starts_with("theme-") => set_theme(app, &id["theme-".len()..]),
            "edit" => {
                let _ = app.emit("desk-command", "edit");
            }
            "tidy" => {
                let _ = app.emit("desk-command", "tidy");
            }
            "taskbar" => {
                taskbar::shutdown();
                let _ = app.emit("taskbar-reset", ());
            }
            "pause" => {
                let on = !PAUSED.load(Ordering::Relaxed);
                PAUSED.store(on, Ordering::Relaxed);
                if on {
                    taskbar::shutdown();
                } else {
                    let _ = app.emit("taskbar-reapply", ());
                }
                if let Some(menu) = app.tray_by_id("brim") {
                    let _ = menu.set_tooltip(Some(if on { "Brim (paused)" } else { "Brim" }));
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                let _ = open_settings(tray.app_handle(), None);
            }
        })
        .build(app)?;
    Ok(())
}

/// Ctrl+Alt+<key> toggles the audio output. Registered on its own thread,
/// re-registered when the setting changes.
fn hotkey_thread(app: AppHandle) {
    let mut current: Option<String> = None;
    let mut msg = MSG::default();
    unsafe {
        // create this thread's message queue
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE);
    }
    loop {
        let wanted = setting(&app, "settings", "hotkey").as_str().map(String::from).unwrap_or_else(|| "O".into());
        if current.as_deref() != Some(wanted.as_str()) {
            unsafe {
                let _ = UnregisterHotKey(None, 1);
                let mut registered = None;
                if let Some(c) = wanted.chars().next().filter(char::is_ascii_alphanumeric) {
                    let mods = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;
                    registered = Some(RegisterHotKey(None, 1, mods, c.to_ascii_uppercase() as u32).is_ok());
                }
                publish(&app, "hotkey", &json!({ "key": wanted, "registered": registered }));
            }
            current = Some(wanted);
        }
        unsafe {
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                if msg.message == WM_HOTKEY {
                    let _ = app.state::<Backend>().audio.lock().unwrap().send(audio::Cmd::Cycle);
                }
            }
        }
        std::thread::sleep(Duration::from_millis(80));
    }
}

static DEVICES_WANTED: AtomicBool = AtomicBool::new(false);

/// Clipboard, downloads, devices, running windows and window upkeep.
fn misc_thread(app: AppHandle) {
    let mut seq = 0u32;
    let mut tick = 0u64;
    let mut seen: std::collections::HashSet<String> = Default::default();
    let desktop_watch = util::Watch::new(&desktop::watched_dirs(), false);
    let download_watch = util::Watch::new(&shell::downloads_dir().into_iter().collect::<Vec<_>>(), true);
    let (mut listed, mut downloading) = (false, false);
    loop {
        std::thread::sleep(Duration::from_millis(500));
        tick += 1;
        // every 5 s; on by default, but not before setup on a fresh install
        if tick % 10 == 1 {
            let store = app.state::<store::Store>();
            if !(store.get("setup").is_null() && store.get("desk0").is_null()) {
                autostart::sync(setting(&app, "settings", "startWithWindows").as_bool().unwrap_or(true));
            }
        }
        let game_mode = setting(&app, "settings", "gameMode").as_bool().unwrap_or(true);
        let paused = PAUSED.load(Ordering::Relaxed);
        let full = win::maintain(&app, game_mode, paused);
        GAME.store(full, Ordering::Relaxed);
        taskbar::enforce();
        // Explorer's icons are hidden only while Brim is showing them itself
        let icons_on = setting(&app, "settings", "desktopIcons").as_bool().unwrap_or(true);
        let screens = app.state::<store::Store>().get("screens");
        let somewhere = win::monitors(&app).iter().any(|m| win::screen_has_icons(&screens, m));
        desktop::enforce(icons_on && somewhere && !paused && desktop::recently_synced());
        // not before setup: a fresh install changes nothing until the user agrees
        let store = app.state::<store::Store>();
        if tick % 4 == 0 && icons_on && !(store.get("setup").is_null() && store.get("desk0").is_null())
            && (desktop_watch.changed() || !listed || tick % 120 == 0)
        {
            let listing = desktop::listing();
            listed = listing.is_some();
            publish(&app, "desktop", &listing);
        }
        if let Some(list) = shell::poll_clipboard(&mut seq) {
            publish(&app, "clipboard", &list);
        }
        if full {
            continue;
        }
        // while something is downloading its age matters, so look every second
        if tick % 2 == 0 && (download_watch.changed() || downloading || tick % 60 == 2 || tick == 2) {
            let list = shell::downloads();
            downloading = list.iter().any(|d| d.partial);
            publish(&app, "downloads", &list);
        }
        if tick % 2 == 1 && app.webview_windows().keys().any(|k| k.starts_with("dock")) {
            publish(&app, "windows", &shell::app_windows());
        }
        // slow to enumerate (~120 ms): every 30 s, and when the notch opens
        if tick % 60 == 1 || DEVICES_WANTED.swap(false, Ordering::Relaxed) {
            match system::connected_devices() {
                Ok(list) => {
                    seen = list.iter().map(|d| d.id.clone()).collect();
                    publish(&app, "devices", &Some(list));
                }
                Err(e) if seen.is_empty() => {
                    eprintln!("[devices] {e}");
                    publish(&app, "devices", &Option::<Vec<system::Connected>>::None);
                }
                Err(_) => {}
            }
        }
    }
}

/// Command-line checks that need no window. Returns true when one ran.
fn cli(args: &[String]) -> bool {
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    match args.first().map(String::as_str) {
        Some("--watchdog") => {
            if let Some(pid) = args.get(1).and_then(|s| s.parse().ok()) {
                taskbar::watchdog(pid);
            }
        }
        Some("--restore-taskbar") => {
            taskbar::restore();
            desktop::restore();
        }
        Some("--probe") => unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let en = audio::enumerator().expect("Core Audio");
            println!("audio: {}", serde_json::to_string_pretty(&audio::read_state(&en)).unwrap());
            println!("defaults by role: {:?}", audio::default_ids(&en));
            for line in audio::endpoint_report(&en) {
                println!("endpoint: {line}");
            }
            println!("media: {}", serde_json::to_string(&media::current().map(|mut m| {
                m.art = m.art.map(|a| format!("{} chars", a.len()));
                m
            })).unwrap());
            println!("devices: {}", match system::connected_devices() {
                Ok(d) => serde_json::to_string_pretty(&d).unwrap(),
                Err(e) => format!("error {e}"),
            });
            println!("battery: {}", serde_json::to_string(&system::battery()).unwrap());
            println!("taskbars: {}", taskbar::taskbars().len());
            println!("recycle bin items: {:?}", shell::recycle_count());
            println!("foreground is full screen: {}", win::probe_fullscreen());
            match net::usage(3600) {
                Ok(u) => println!("per-app usage (1 h): {} entries: {}", u.len(), serde_json::to_string(&u.iter().take(5).collect::<Vec<_>>()).unwrap()),
                Err(e) => println!("per-app usage error: {e}"),
            }
        },
        // cycle outputs three times like the hotkey, then restore each role
        Some("--audio-cycle-test") => unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let en = audio::enumerator().expect("Core Audio");
            let before = audio::default_ids(&en);
            println!("before: {before:?}");
            let mut calls_held = true;
            for step in 1..=3 {
                if let Some(id) = audio::next_output(&en, &[]) {
                    println!("cycle {step}: {:?}", audio::set_default(&en, &id));
                }
                let now = audio::default_ids(&en);
                println!("  now: {now:?}");
                calls_held &= before[1] == before[2] || now[2] == before[2];
            }
            for (i, id) in before.iter().enumerate() {
                if let Some(id) = id {
                    let _ = audio::set_role(id, i);
                }
            }
            println!("separate calls device never moved: {calls_held}");
            println!("restored correctly: {}", audio::default_ids(&en) == before);
        },
        // switch to another output, verify, then restore each role
        Some("--audio-switch-test") => unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let en = audio::enumerator().expect("Core Audio");
            let before = audio::default_ids(&en);
            let backup = store::data_dir().join("audio-before-test.json");
            std::fs::write(&backup, serde_json::to_vec(&before).unwrap()).expect("backup");
            let outputs = audio::list(&en, windows::Win32::Media::Audio::eRender);
            let Some(other) = outputs.iter().find(|d| !d.is_default) else {
                println!("only one output device; nothing to switch to");
                return true;
            };
            println!("original: {:?}", before);
            println!("switching to {} ({})", other.name, other.detail);
            let r = audio::set_default(&en, &other.id);
            println!("switch result: {r:?}");
            println!("now: {:?}", audio::default_ids(&en));
            for (i, id) in before.iter().enumerate() {
                if let Some(id) = id {
                    println!("restore role {i}: {:?}", audio::set_role(id, i));
                }
            }
            let after = audio::default_ids(&en);
            println!("restored correctly: {}", after == before);
        },
        _ => return false,
    }
    true
}

pub fn run() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if cli(&args) {
        return;
    }
    // one instance only
    unsafe {
        let _ = windows::Win32::System::Threading::CreateMutexW(None, false, windows::core::w!("Local\\BrimSingleInstance"));
        if windows::Win32::Foundation::GetLastError() == windows::Win32::Foundation::ERROR_ALREADY_EXISTS {
            eprintln!("Brim is already running");
            return;
        }
    }
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        taskbar::shutdown();
        desktop::shutdown();
        default_hook(info);
    }));
    // a previous run may have ended without restoring
    taskbar::restore();
    desktop::restore();

    let (audio_tx, audio_rx) = channel();
    let (media_tx, media_rx) = channel();
    let app = tauri::Builder::default()
        .manage(Backend { audio: Mutex::new(audio_tx), media: Mutex::new(media_tx) })
        .manage(store::Store::load())
        .invoke_handler(tauri::generate_handler![call])
        .setup(move |app| {
            let handle = app.handle().clone();
            let h = handle.clone();
            std::thread::spawn(move || audio::run(h, audio_rx));
            let h = handle.clone();
            std::thread::spawn(move || media::run(h, media_rx));
            let h = handle.clone();
            std::thread::spawn(move || system::run(h));
            let h = handle.clone();
            std::thread::spawn(move || hotkey_thread(h));
            if let Err(e) = tray(&handle) {
                eprintln!("[tray] {e}");
            }
            let h = handle.clone();
            std::thread::spawn(move || net::run(h));
            // first run: nothing saved yet
            let store = handle.state::<store::Store>();
            if store.get("setup").is_null() && store.get("desk0").is_null() {
                open_wizard(&handle)?;
            }
            for m in win::monitors(&handle) {
                // a failure here is retried by win::maintain
                for kind in [win::Kind::Desk, win::Kind::Notch] {
                    if let Err(e) = win::create(&handle, kind, &m) {
                        eprintln!("[win] {e}");
                    }
                }
            }
            std::thread::spawn(move || misc_thread(handle));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Brim");
    app.run(|_, event| match event {
        // closing the settings window must not quit
        tauri::RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
        tauri::RunEvent::Exit => {
            taskbar::shutdown();
            desktop::shutdown();
        }
        _ => {}
    });
}
