//! Hide and restyle the Windows taskbar. Nothing persistent is changed: windows
//! are hidden with ShowWindow and styled with SetWindowCompositionAttribute.
//! Restore runs on exit, panic, next start, and from a watchdog process that
//! survives a force-kill.
use std::sync::Mutex;

use serde::Deserialize;
use windows::core::{s, w, BOOL};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
use windows::Win32::System::Threading::*;
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::store::data_dir;

#[derive(Deserialize, Clone, Default)]
pub struct MonitorCfg {
    /// physical origin of the monitor this applies to
    pub x: i32,
    pub y: i32,
    pub hide: bool,
    /// default | transparent | translucent | blur
    pub style: String,
}

static CONFIG: Mutex<Vec<MonitorCfg>> = Mutex::new(Vec::new());
static WATCHDOG: Mutex<bool> = Mutex::new(false);

fn marker() -> std::path::PathBuf {
    data_dir().join("taskbar.dirty")
}

unsafe extern "system" fn collect(hwnd: HWND, l: LPARAM) -> BOOL {
    let mut class = [0u16; 40];
    let n = GetClassNameW(hwnd, &mut class) as usize;
    let c = String::from_utf16_lossy(&class[..n]);
    if c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd" {
        (*(l.0 as *mut Vec<HWND>)).push(hwnd);
    }
    true.into()
}

pub fn taskbars() -> Vec<HWND> {
    let mut v: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut v as *mut _ as isize));
    }
    v
}

#[repr(C)]
struct AccentPolicy {
    state: u32,
    flags: u32,
    color: u32, // AABBGGRR
    animation: u32,
}

#[repr(C)]
struct CompositionData {
    attribute: u32,
    data: *mut core::ffi::c_void,
    size: usize,
}

fn set_accent(hwnd: HWND, style: &str) -> bool {
    let (state, color) = match style {
        "transparent" => (2, 0x0000_0000),
        "translucent" => (2, 0x8000_0000),
        "blur" => (4, 0x4020_2020),
        _ => (0, 0),
    };
    let mut policy = AccentPolicy { state, flags: if state == 2 { 2 } else { 0 }, color, animation: 0 };
    let mut data = CompositionData { attribute: 19, data: &mut policy as *mut _ as _, size: size_of::<AccentPolicy>() };
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else { return false };
        let Some(f) = GetProcAddress(user32, s!("SetWindowCompositionAttribute")) else { return false };
        let f = std::mem::transmute::<_, unsafe extern "system" fn(HWND, *mut CompositionData) -> BOOL>(f);
        f(hwnd, &mut data).as_bool()
    }
}

fn config_for(cfg: &[MonitorCfg], hwnd: HWND) -> Option<MonitorCfg> {
    use windows::Win32::Graphics::Gdi::*;
    unsafe {
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(mon, &mut info).as_bool() {
            return None;
        }
        let r: RECT = info.rcMonitor;
        cfg.iter().find(|c| c.x == r.left && c.y == r.top).cloned()
    }
}

/// Re-applied on a timer: Windows re-shows the taskbar now and then, and an
/// Explorer restart creates new taskbar windows.
pub fn enforce() {
    let cfg = CONFIG.lock().unwrap().clone();
    if cfg.iter().all(|c| !c.hide && c.style == "default") {
        return;
    }
    // another process (--restore-taskbar) may have removed the marker
    if !marker().exists() {
        write_marker(&cfg);
    }
    for hwnd in taskbars() {
        let Some(c) = config_for(&cfg, hwnd) else { continue };
        unsafe {
            if c.hide {
                if IsWindowVisible(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
            } else if !IsWindowVisible(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_SHOWNA);
            }
        }
        if c.style != "default" {
            set_accent(hwnd, &c.style);
        }
    }
}

fn write_marker(cfg: &[MonitorCfg]) {
    let styled = cfg.iter().any(|c| c.style != "default");
    let _ = std::fs::write(marker(), if styled { "styled" } else { "hidden" });
}

/// True when the monitor at (x, y) has a taskbar on screen.
pub fn visible_on(x: i32, y: i32) -> bool {
    let probe = [MonitorCfg { x, y, ..Default::default() }];
    taskbars().into_iter().any(|h| config_for(&probe, h).is_some() && unsafe { IsWindowVisible(h).as_bool() })
}

/// Shows every taskbar and clears any style Brim set.
pub fn restore() {
    restore_with(std::fs::read_to_string(marker()).unwrap_or_default().contains("styled"));
}

fn restore_with(styled: bool) {
    for hwnd in taskbars() {
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNA);
        }
        if styled {
            set_accent(hwnd, "default");
        }
    }
    let _ = std::fs::remove_file(marker());
}

/// Returns false when the taskbar could not be hidden.
pub fn apply(cfg: Vec<MonitorCfg>) -> bool {
    let changes = cfg.iter().any(|c| c.hide || c.style != "default");
    // start from a clean state, so removed styles do not linger
    shutdown();
    *CONFIG.lock().unwrap() = cfg.clone();
    if !changes {
        return true;
    }
    // failsafes first, change second
    write_marker(&cfg);
    start_watchdog();
    enforce();
    taskbars()
        .into_iter()
        .all(|h| !config_for(&cfg, h).is_some_and(|c| c.hide) || !unsafe { IsWindowVisible(h).as_bool() })
}

pub fn shutdown() {
    let cfg = std::mem::take(&mut *CONFIG.lock().unwrap());
    let applied = cfg.iter().any(|c| c.hide || c.style != "default");
    let marked = std::fs::read_to_string(marker());
    // restore whenever something was applied, even if the marker is gone
    if applied || marked.is_ok() {
        restore_with(cfg.iter().any(|c| c.style != "default") || marked.is_ok_and(|m| m.contains("styled")));
    }
}

pub(crate) fn start_watchdog() {
    let mut started = WATCHDOG.lock().unwrap();
    if *started {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    use std::os::windows::process::CommandExt;
    let r = std::process::Command::new(exe)
        .args(["--watchdog", &std::process::id().to_string()])
        .creation_flags(CREATE_NO_WINDOW.0)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
    match r {
        Ok(child) => {
            println!("[taskbar] watchdog pid {}", child.id());
            *started = true;
        }
        Err(e) => eprintln!("[taskbar] watchdog failed: {e}"),
    }
}

/// `--watchdog <pid>`: wait for Brim to die for any reason, then restore.
pub fn watchdog(pid: u32) {
    unsafe {
        if let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            WaitForSingleObject(h, INFINITE);
            let _ = CloseHandle(h);
        }
    }
    if marker().exists() {
        restore();
    }
    crate::desktop::restore();
}
