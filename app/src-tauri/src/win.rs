//! Window creation and the Win32 behaviour Tauri does not expose:
//! no-activate, window regions (click-through), desktop level, topmost.
use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::core::w;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone, Serialize)]
pub struct Mon {
    pub index: usize,
    pub primary: bool,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_w: i32,
    pub work_h: i32,
    pub scale: f64,
}

/// Monitors in physical pixels, primary first then left to right.
pub fn monitors(app: &AppHandle) -> Vec<Mon> {
    let mut list: Vec<Mon> = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let (p, s, wa) = (m.position(), m.size(), m.work_area());
            Mon {
                index: 0,
                primary: p.x == 0 && p.y == 0,
                x: p.x,
                y: p.y,
                w: s.width as i32,
                h: s.height as i32,
                work_x: wa.position.x,
                work_y: wa.position.y,
                work_w: wa.size.width as i32,
                work_h: wa.size.height as i32,
                scale: m.scale_factor(),
            }
        })
        .collect();
    list.sort_by_key(|m| (!m.primary, m.x, m.y));
    for (i, m) in list.iter_mut().enumerate() {
        m.index = i;
    }
    list
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Notch,
    Desk,
    Dock,
}

pub const NOTCH_W: f64 = 800.0;
pub const NOTCH_H: f64 = 720.0;
pub const DOCK_H: f64 = 420.0;

pub fn hwnd_of(w: &WebviewWindow) -> Option<HWND> {
    w.hwnd().ok().map(|h| HWND(h.0 as _))
}

/// Target physical rect for a window of this kind on a monitor.
fn target_rect(kind: Kind, m: &Mon) -> (i32, i32, i32, i32) {
    match kind {
        Kind::Notch => {
            let w = ((NOTCH_W * m.scale) as i32).min(m.w);
            // never past the work area (the panel then scrolls)
            let h = ((NOTCH_H * m.scale) as i32).min(m.work_y + m.work_h - m.y);
            (m.work_x + (m.work_w - w) / 2, m.y, w, h)
        }
        Kind::Desk => (m.work_x, m.work_y, m.work_w, m.work_h),
        Kind::Dock => {
            let h = (DOCK_H * m.scale) as i32;
            // sit above a visible Windows taskbar, at the screen edge otherwise
            let bottom = if crate::taskbar::visible_on(m.x, m.y) { m.work_y + m.work_h } else { m.y + m.h };
            (m.x, bottom - h, m.w, h)
        }
    }
}

pub fn label(kind: Kind, index: usize) -> String {
    let k = match kind {
        Kind::Notch => "notch",
        Kind::Desk => "desk",
        Kind::Dock => "dock",
    };
    format!("{k}-{index}")
}

/// ShowWindow alone leaves the page drawing and running its timers at full
/// rate; telling WebView2 it is invisible stops that.
fn set_rendering(win: &WebviewWindow, hwnd: HWND, on: bool) {
    static LAST: Mutex<Option<HashMap<isize, bool>>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap();
    if last.get_or_insert_with(HashMap::new).insert(hwnd.0 as isize, on).unwrap_or(true) == on {
        return;
    }
    let _ = win.with_webview(move |w| unsafe {
        let _ = w.controller().SetIsVisible(on);
    });
}

/// Whether Brim's icon layer is meant to be on this monitor.
pub fn screen_has_icons(screens: &serde_json::Value, m: &Mon) -> bool {
    let s = screens.get(format!("{},{}", m.x, m.y));
    let get = |k: &str, default: bool| s.and_then(|s| s.get(k)).and_then(|v| v.as_bool()).unwrap_or(default);
    get("icons", get("widgets", m.primary))
}

/// The user's per-screen choice (store key "screens", by monitor origin).
pub fn screen_allows(screens: &serde_json::Value, kind: Kind, m: &Mon) -> bool {
    let s = screens.get(format!("{},{}", m.x, m.y));
    let get = |k: &str, default: bool| s.and_then(|s| s.get(k)).and_then(|v| v.as_bool()).unwrap_or(default);
    match kind {
        Kind::Notch => get("notch", true),
        // the desktop layer carries both widgets and icon tiles
        Kind::Desk => {
            let widgets = get("widgets", m.primary);
            widgets || get("icons", widgets)
        }
        Kind::Dock => true,
    }
}

fn wanted(app: &AppHandle, kind: Kind, m: &Mon) -> bool {
    let store = app.state::<crate::store::Store>();
    // nothing is applied to the desktop while the first-run wizard is open
    let fresh = store.get("setup").is_null() && store.get("desk0").is_null();
    let pending = kind != Kind::Dock && fresh && app.get_webview_window("wizard").is_some();
    !pending && screen_allows(&store.get("screens"), kind, m)
}

pub fn create(app: &AppHandle, kind: Kind, m: &Mon) -> tauri::Result<()> {
    let name = label(kind, m.index);
    if app.get_webview_window(&name).is_some() {
        return Ok(());
    }
    let win = WebviewWindowBuilder::new(app, &name, WebviewUrl::App("index.html".into()))
        .title(format!("Brim {name}"))
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(kind != Kind::Desk)
        .focused(false)
        .visible(false)
        .inner_size(100.0, 100.0)
        .build()?;
    let Some(hwnd) = hwnd_of(&win) else { return Ok(()) };
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let ex = (ex | (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize) & !(WS_EX_APPWINDOW.0 as isize);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
    }
    // Start fully click-through; the page reports its shape once it has drawn.
    set_region(hwnd, Some(&[]), m.scale);
    place(hwnd, kind, m);
    if wanted(app, kind, m) {
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
    }
    if kind == Kind::Desk {
        sink_to_desktop(hwnd);
    }
    // A cross-monitor move can trigger a DPI resize, so place once more.
    place(hwnd, kind, m);
    let mut r = RECT::default();
    unsafe {
        let _ = GetWindowRect(hwnd, &mut r);
    }
    println!(
        "[win] {name}: window ({},{}) {}x{} on monitor ({},{}) {}x{} scale {}",
        r.left,
        r.top,
        r.right - r.left,
        r.bottom - r.top,
        m.x,
        m.y,
        m.w,
        m.h,
        m.scale
    );
    Ok(())
}

fn place(hwnd: HWND, kind: Kind, m: &Mon) {
    let (x, y, w, h) = target_rect(kind, m);
    let after = if kind == Kind::Desk { HWND_BOTTOM } else { HWND_TOPMOST };
    unsafe {
        let _ = SetWindowPos(hwnd, Some(after), x, y, w, h, SWP_NOACTIVATE);
    }
}

/// Read-only check of the current foreground window, for `--probe`.
pub fn probe_fullscreen() -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        let mut r = RECT::default();
        if !GetMonitorInfoW(MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST), &mut info).as_bool() || GetWindowRect(fg, &mut r).is_err() {
            return false;
        }
        let m = info.rcMonitor;
        is_fullscreen((r.left, r.top, r.right, r.bottom), (m.left, m.top, m.right, m.bottom), IsZoomed(fg).as_bool(), GetWindowLongPtrW(fg, GWL_STYLE) as u32)
    }
}

/// Owned by Progman: stays with the desktop, so Win+D leaves it visible.
pub fn sink_to_desktop(hwnd: HWND) {
    unsafe {
        if let Ok(progman) = FindWindowW(w!("Progman"), None) {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, progman.0 as isize);
        }
        let _ = SetWindowPos(hwnd, Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

#[derive(Deserialize, Clone)]
pub struct Shape {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub r: f64,
    /// round only the bottom corners (notch shape)
    #[serde(default)]
    pub flat_top: bool,
}

/// Limits the window to the given shapes (CSS px). Everything outside does not
/// paint and does not hit-test, so clicks reach whatever is underneath.
/// `None` removes the limit.
pub fn set_region(hwnd: HWND, shapes: Option<&[Shape]>, scale: f64) {
    unsafe {
        let Some(shapes) = shapes else {
            // removing the region (NULL) did not take on these windows: set a
            // region that covers the whole window instead
            let mut wr = RECT::default();
            let _ = GetWindowRect(hwnd, &mut wr);
            apply_region(hwnd, CreateRectRgn(0, 0, wr.right - wr.left, wr.bottom - wr.top));
            return;
        };
        // client origin relative to the window origin
        let mut origin = POINT::default();
        let _ = ClientToScreen(hwnd, &mut origin);
        let mut wr = RECT::default();
        let _ = GetWindowRect(hwnd, &mut wr);
        let (ox, oy) = (origin.x - wr.left, origin.y - wr.top);
        let total = CreateRectRgn(0, 0, 0, 0);
        for s in shapes {
            let px = |v: f64| (v * scale).round() as i32;
            let (l, t) = (ox + px(s.x), oy + px(s.y));
            let (r, b) = (ox + px(s.x + s.w), oy + px(s.y + s.h));
            let d = px(s.r * 2.0);
            let part = if d > 0 { CreateRoundRectRgn(l, t, r + 1, b + 1, d, d) } else { CreateRectRgn(l, t, r, b) };
            CombineRgn(Some(total), Some(total), Some(part), RGN_OR);
            if s.flat_top && d > 0 {
                let top = CreateRectRgn(l, t, r, t + (b - t) / 2);
                CombineRgn(Some(total), Some(total), Some(top), RGN_OR);
                let _ = DeleteObject(top.into());
            }
            let _ = DeleteObject(part.into());
        }
        apply_region(hwnd, total);
    }
}

/// The system owns the region after a successful call.
unsafe fn apply_region(hwnd: HWND, region: HRGN) {
    if SetWindowRgn(hwnd, Some(region), true) == 0 {
        eprintln!("[win] SetWindowRgn failed for {:?}", hwnd.0);
        let _ = DeleteObject(region.into());
    }
}

static PREVIOUS: Mutex<Option<HashMap<isize, isize>>> = Mutex::new(None);

/// Text fields need the keyboard. Only on an explicit click: drop no-activate,
/// take focus, and give it back afterwards.
pub fn set_input_focus(win: &WebviewWindow, on: bool) {
    let Some(hwnd) = hwnd_of(win) else { return };
    let mut guard = PREVIOUS.lock().unwrap();
    let map = guard.get_or_insert_with(HashMap::new);
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if on {
            let fg = GetForegroundWindow();
            if fg != hwnd {
                map.insert(hwnd.0 as isize, fg.0 as isize);
            }
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex & !(WS_EX_NOACTIVATE.0 as isize));
            let _ = SetForegroundWindow(hwnd);
            let _ = win.set_focus();
        } else {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | WS_EX_NOACTIVATE.0 as isize);
            if let Some(prev) = map.remove(&(hwnd.0 as isize)) {
                if GetForegroundWindow() == hwnd {
                    let _ = SetForegroundWindow(HWND(prev as _));
                }
            }
            if win.label().starts_with("desk") {
                let _ = SetWindowPos(hwnd, Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
    }
}

/// Covering the monitor is not enough: a maximized window on a monitor without
/// a taskbar does too. Full-screen apps drop the caption (and, when they were
/// maximized first, the resize frame).
pub fn is_fullscreen(win: (i32, i32, i32, i32), mon: (i32, i32, i32, i32), zoomed: bool, style: u32) -> bool {
    let covers = win.0 <= mon.0 && win.1 <= mon.1 && win.2 >= mon.2 && win.3 >= mon.3;
    let captioned = style & WS_CAPTION.0 == WS_CAPTION.0;
    let maximized_frame = zoomed && style & WS_THICKFRAME.0 != 0;
    covers && !captioned && !maximized_frame
}

/// True when the foreground window covers the whole monitor (game, video).
pub fn fullscreen_on(m: &Mon) -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() || fg == GetShellWindow() {
            return false;
        }
        let mut class = [0u16; 64];
        let n = GetClassNameW(fg, &mut class) as usize;
        let class = String::from_utf16_lossy(&class[..n]);
        if class == "WorkerW" || class == "Progman" {
            return false;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == std::process::id() {
            return false;
        }
        let mut r = RECT::default();
        if GetWindowRect(fg, &mut r).is_err() {
            return false;
        }
        is_fullscreen(
            (r.left, r.top, r.right, r.bottom),
            (m.x, m.y, m.x + m.w, m.y + m.h),
            IsZoomed(fg).as_bool(),
            GetWindowLongPtrW(fg, GWL_STYLE) as u32,
        )
    }
}

/// Re-assert z-order, hide over full-screen apps (game mode), follow monitor
/// changes and re-attach the desktop layer if Explorer restarted.
/// Returns true while any monitor shows a full-screen app.
pub fn maintain(app: &AppHandle, game_mode: bool, paused: bool) -> bool {
    let mut any_full = false;
    let mons = monitors(app);
    // a monitor that was plugged in, or one that went away
    for m in &mons {
        for kind in [Kind::Desk, Kind::Notch] {
            if app.get_webview_window(&label(kind, m.index)).is_none() {
                if let Err(e) = create(app, kind, m) {
                    eprintln!("[win] {e}");
                }
            }
        }
    }
    for (name, w) in app.webview_windows() {
        let index = name.split_once('-').and_then(|(_, i)| i.parse::<usize>().ok());
        if index.is_some_and(|i| i >= mons.len()) {
            if let Some(h) = hwnd_of(&w) {
                unsafe {
                    let _ = ShowWindow(h, SW_HIDE);
                }
            }
        }
    }
    for m in &mons {
        let full = game_mode && fullscreen_on(m);
        any_full |= full;
        for kind in [Kind::Notch, Kind::Dock, Kind::Desk] {
            let Some(w) = app.get_webview_window(&label(kind, m.index)) else { continue };
            let Some(hwnd) = hwnd_of(&w) else { continue };
            unsafe {
                let mut r = RECT::default();
                let _ = GetWindowRect(hwnd, &mut r);
                let (x, y, wd, ht) = target_rect(kind, m);
                if (r.left, r.top, r.right - r.left, r.bottom - r.top) != (x, y, wd, ht) {
                    place(hwnd, kind, m);
                }
                if kind == Kind::Desk {
                    let owner = GetWindow(hwnd, GW_OWNER).unwrap_or_default();
                    if !IsWindow(Some(owner)).as_bool() {
                        sink_to_desktop(hwnd);
                    }
                }
                let visible = IsWindowVisible(hwnd).as_bool();
                let hide = full || paused || !wanted(app, kind, m);
                // only for windows switched off in settings: a window hidden for a
                // full-screen app must keep its timers (the desk's heartbeat)
                set_rendering(&w, hwnd, wanted(app, kind, m));
                if hide && visible {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                } else if !hide {
                    if !visible {
                        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                    }
                    if kind == Kind::Notch || (kind == Kind::Dock && !crate::trayicons::holds_topmost()) {
                        let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                    }
                }
            }
        }
    }
    any_full
}

#[cfg(test)]
mod tests {
    use super::*;

    const MON: (i32, i32, i32, i32) = (0, 0, 2560, 1440);
    const NORMAL: u32 = WS_CAPTION.0 | WS_THICKFRAME.0;

    #[test]
    fn maximized_windows_are_not_fullscreen() {
        // the rectangle from the bug report
        assert!(!is_fullscreen((-8, -8, 2568, 1448), MON, true, NORMAL));
        // custom title bar apps keep only the resize frame
        assert!(!is_fullscreen((-8, -8, 2568, 1448), MON, true, WS_THICKFRAME.0));
    }

    #[test]
    fn borderless_covering_windows_are_fullscreen() {
        assert!(is_fullscreen(MON, MON, false, WS_POPUP.0));
        // browser video entered from a maximized window stays "zoomed"
        assert!(is_fullscreen(MON, MON, true, WS_POPUP.0));
        assert!(!is_fullscreen((0, 0, 2560, 1400), MON, false, WS_POPUP.0));
    }
}
