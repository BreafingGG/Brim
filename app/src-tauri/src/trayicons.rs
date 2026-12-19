//! The notification-area icons, read from the classic tray toolbars that
//! explorer (here with StartAllBack) keeps up to date even while the taskbar is
//! hidden. A click is delivered to the icon's owner the way explorer does it,
//! through the callback message the app registered. Nothing about the taskbar
//! is changed.
//!
//! Windows 11's own XAML tray has no such toolbars: `list` returns None there.
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, POINT, WPARAM};
use windows::Win32::System::Diagnostics::Debug::ReadProcessMemory;
use windows::Win32::System::Memory::{VirtualAllocEx, VirtualFreeEx, MEM_COMMIT, MEM_RELEASE, MEM_RESERVE, PAGE_READWRITE};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_OPERATION, PROCESS_VM_READ};
use windows::Win32::UI::WindowsAndMessaging::*;

const TB_GETBUTTON: u32 = WM_USER + 23;
const TB_BUTTONCOUNT: u32 = WM_USER + 24;
const TBSTATE_HIDDEN: u8 = 0x08;
const NIN_SELECT: u32 = WM_USER;

/// What explorer keeps for one icon (layout read on build 26300).
#[derive(Clone)]
struct Entry {
    hwnd: isize,
    uid: u32,
    msg: u32,
    /// NOTIFYICON_VERSION the app asked for: 0, 3 or 4
    version: u32,
    hicon: u64,
    tip: String,
}

#[derive(Serialize, Clone)]
pub struct TrayIcon {
    pub hwnd: isize,
    pub uid: u32,
    pub title: String,
    pub icon: Option<String>,
}

fn toolbars() -> Vec<HWND> {
    let child = |parent: HWND, class: PCWSTR| unsafe { FindWindowExW(Some(parent), None, class, None).ok() };
    let mut bars = Vec::new();
    unsafe {
        if let Ok(tray) = FindWindowW(w!("Shell_TrayWnd"), None) {
            if let Some(notify) = child(tray, w!("TrayNotifyWnd")) {
                let holder = child(notify, w!("SysPager")).unwrap_or(notify);
                bars.extend(child(holder, w!("ToolbarWindow32")));
            }
        }
        if let Ok(overflow) = FindWindowW(w!("NotifyIconOverflowWindow"), None) {
            bars.extend(child(overflow, w!("ToolbarWindow32")));
        }
    }
    bars
}

unsafe fn read(process: HANDLE, at: usize, into: &mut [u8]) -> bool {
    ReadProcessMemory(process, at as _, into.as_mut_ptr() as _, into.len(), None).is_ok()
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
}

fn u64_at(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap())
}

/// The buttons of one toolbar; the ones marked hidden only when asked for.
fn buttons(bar: HWND, hidden: bool, out: &mut Vec<Entry>) {
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(bar, Some(&mut pid));
        let Ok(process) = OpenProcess(PROCESS_VM_OPERATION | PROCESS_VM_READ | PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return };
        // the toolbar writes its answer here, in its own process
        let remote = VirtualAllocEx(process, None, 64, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        if !remote.is_null() {
            let send = |msg: u32, wparam: usize, lparam: isize| {
                let mut r = 0usize;
                let ok = SendMessageTimeoutW(bar, msg, WPARAM(wparam), LPARAM(lparam), SMTO_ABORTIFHUNG, 1000, Some(&mut r));
                (ok.0 != 0).then_some(r)
            };
            for i in 0..send(TB_BUTTONCOUNT, 0, 0).unwrap_or(0).min(200) {
                // TBBUTTON: state at 8, dwData at 16
                let mut button = [0u8; 32];
                if send(TB_GETBUTTON, i, remote as isize).unwrap_or(0) == 0 || !read(process, remote as usize, &mut button) || (!hidden && button[8] & TBSTATE_HIDDEN != 0) {
                    continue;
                }
                // hwnd, uID, message, (reserved), version, hIcon ... tooltip at 568
                let mut data = [0u8; 568 + 256];
                if !read(process, u64_at(&button, 16) as usize, &mut data) {
                    continue;
                }
                let tip: Vec<u16> = data[568..].chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&c| c != 0).collect();
                out.push(Entry {
                    hwnd: u64_at(&data, 0) as isize,
                    uid: u32_at(&data, 8),
                    msg: u32_at(&data, 12),
                    version: u32_at(&data, 20),
                    hicon: u64_at(&data, 24),
                    tip: String::from_utf16_lossy(&tip),
                });
            }
            let _ = VirtualFreeEx(process, remote, 0, MEM_RELEASE);
        }
        let _ = CloseHandle(process);
    }
}

/// Every icon that is in the tray or its overflow, once. None without the
/// classic toolbars.
fn entries() -> Option<Vec<Entry>> {
    let bars = toolbars();
    if bars.is_empty() {
        return None;
    }
    let mut all = Vec::new();
    // overflow first: that is what the button stands for
    for bar in bars.into_iter().rev() {
        // Explorer makes the overflow window only once someone opens it, which
        // with the taskbar hidden can be never after a restart. Until then the
        // overflow icons are just the hidden buttons of the taskbar's toolbar.
        let no_overflow = all.is_empty();
        buttons(bar, no_overflow, &mut all);
    }
    let mut seen = HashSet::new();
    // explorer drops the icons of dead apps only when the pointer passes them
    all.retain(|e| unsafe { IsWindow(Some(HWND(e.hwnd as _))).as_bool() } && seen.insert((e.hwnd, e.uid)));
    Some(all)
}

fn owner_pid(hwnd: isize) -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(HWND(hwnd as _), Some(&mut pid)) };
    pid
}

pub fn list() -> Option<Vec<TrayIcon>> {
    static PICTURES: Mutex<Option<HashMap<u64, Option<String>>>> = Mutex::new(None);
    let entries = entries()?;
    let mut guard = PICTURES.lock().unwrap_or_else(|e| e.into_inner());
    let pictures = guard.get_or_insert_with(HashMap::new);
    // apps that animate their icon make new handles all the time
    if pictures.len() > 300 {
        pictures.clear();
    }
    Some(entries.into_iter().map(|e| {
        let icon = pictures.entry(e.hicon).or_insert_with(|| crate::shell::handle_icon(e.hicon)).clone();
        // a few icon handles cannot be drawn from here: show the app's own icon
        let icon = icon.or_else(|| crate::audio::process_path(owner_pid(e.hwnd)).and_then(|p| crate::shell::icon(&p)));
        let title = if e.tip.is_empty() {
            crate::audio::process_name(owner_pid(e.hwnd)).unwrap_or_else(|| "App".into())
        } else {
            e.tip
        };
        TrayIcon { hwnd: e.hwnd, uid: e.uid, title, icon }
    }).collect())
}

/// The taskbar's own network icon (StartAllBack's), with the picture Windows
/// shows. A click on it opens the normal network flyout.
pub fn network() -> Option<TrayIcon> {
    let owner = unsafe { FindWindowW(w!("SIBNetworkIcon"), None).ok()? };
    list()?.into_iter().find(|i| i.hwnd == owner.0 as isize)
}

/// (wParam, lParam) pairs explorer sends for a click, by the app's version.
fn messages(action: &str, uid: u32, msg_version: u32, at: POINT) -> Result<Vec<(usize, isize)>, String> {
    let mut events = match action {
        "left" => vec![WM_LBUTTONDOWN, WM_LBUTTONUP],
        "right" => vec![WM_RBUTTONDOWN, WM_RBUTTONUP],
        "double" => vec![WM_LBUTTONDBLCLK, WM_LBUTTONUP],
        _ => return Err("Unknown click".into()),
    };
    if msg_version >= 3 {
        match action {
            "left" => events.push(NIN_SELECT),
            "right" => events.push(WM_CONTEXTMENU),
            _ => {}
        }
    }
    let word = |lo: u32, hi: u32| ((lo & 0xffff) | (hi << 16)) as isize;
    Ok(events.into_iter().map(|e| {
        if msg_version >= 4 {
            (word(at.x as u32, at.y as u32) as u32 as usize, word(e, uid))
        } else {
            (uid as usize, e as isize)
        }
    }).collect())
}

pub fn click(hwnd: isize, uid: u32, action: &str) -> Result<(), String> {
    let e = entries().unwrap_or_default().into_iter().find(|e| e.hwnd == hwnd && e.uid == uid).ok_or("That icon is gone")?;
    let mut at = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut at);
        // lets the app bring its window or menu to the front, as after a tray click
        let _ = AllowSetForegroundWindow(owner_pid(hwnd));
        for (wparam, lparam) in messages(action, e.uid, e.version, at)? {
            PostMessageW(Some(HWND(hwnd as _)), e.msg, WPARAM(wparam), LPARAM(lparam))
                .map_err(|_| "Windows did not let the click through to that app")?;
        }
    }
    HELD.store(now() + 15_000, Ordering::Relaxed);
    Ok(())
}

// The dock is normally re-raised twice a second, which would cover the menus
// and flyouts that tray icons open.
static HELD: AtomicU64 = AtomicU64::new(0);

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub fn holds_topmost() -> bool {
    now() < HELD.load(Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn click_messages_follow_the_version() {
        let at = POINT { x: 10, y: 20 };
        assert_eq!(messages("left", 7, 0, at).unwrap(), vec![(7, WM_LBUTTONDOWN as isize), (7, WM_LBUTTONUP as isize)]);
        assert_eq!(messages("right", 7, 3, at).unwrap().last(), Some(&(7, WM_CONTEXTMENU as isize)));
        let v4 = messages("right", 7, 4, at).unwrap();
        assert_eq!(v4.last(), Some(&((20 << 16 | 10) as usize, (7 << 16 | WM_CONTEXTMENU) as isize)));
    }
}

#[cfg(test)]
mod native {
    //! Run against this PC's real tray with Brim running:
    //! `cargo test --lib tray_native -- --ignored --nocapture`
    use super::*;
    use std::time::Duration;
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Shell::*;

    static GOT: Mutex<Vec<(usize, isize)>> = Mutex::new(Vec::new());
    const CALLBACK: u32 = WM_APP + 7;

    unsafe extern "system" fn proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> windows::Win32::Foundation::LRESULT {
        if m == CALLBACK {
            GOT.lock().unwrap().push((w.0, l.0));
        }
        DefWindowProcW(h, m, w, l)
    }

    fn pump(ms: u64) {
        let end = now() + ms;
        let mut msg = MSG::default();
        while now() < end {
            unsafe {
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    DispatchMessageW(&msg);
                }
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// An icon of our own, per tray version: what explorer stored is read back,
    /// and a forwarded click has to arrive in that version's format.
    #[test]
    #[ignore = "adds a short-lived icon to this PC's tray"]
    fn tray_native_own_icon() {
        unsafe {
            let class = w!("BrimTrayTest");
            let module = GetModuleHandleW(None).unwrap();
            RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(proc), lpszClassName: class, hInstance: module.into(), ..Default::default() });
            let hwnd = CreateWindowExW(Default::default(), class, class, WS_OVERLAPPED, 0, 0, 0, 0, None, None, Some(module.into()), None).unwrap();
            for version in [0u32, NOTIFYICON_VERSION, NOTIFYICON_VERSION_4] {
                let mut d = NOTIFYICONDATAW { cbSize: size_of::<NOTIFYICONDATAW>() as u32, hWnd: hwnd, uID: 42, uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP, uCallbackMessage: CALLBACK, hIcon: LoadIconW(None, IDI_INFORMATION).unwrap(), ..Default::default() };
                for (i, c) in "Brim tray test".encode_utf16().enumerate() {
                    d.szTip[i] = c;
                }
                assert!(Shell_NotifyIconW(NIM_ADD, &d).as_bool());
                if version != 0 {
                    d.Anonymous.uVersion = version;
                    assert!(Shell_NotifyIconW(NIM_SETVERSION, &d).as_bool());
                }
                pump(400);
                let found = entries().unwrap().into_iter().find(|e| e.hwnd == hwnd.0 as isize);
                let picture = list().unwrap().into_iter().find(|i| i.hwnd == hwnd.0 as isize);
                let _ = found.as_ref().map(|e| println!("TRAY own: asked version {version}, read version={} uid={} msg_ok={} tip={:?} picture={}", e.version, e.uid, e.msg == CALLBACK, e.tip, picture.as_ref().is_some_and(|p| p.icon.is_some())));
                let mut results = Vec::new();
                for action in ["left", "right", "double"] {
                    GOT.lock().unwrap().clear();
                    let sent = click(hwnd.0 as isize, 42, action);
                    pump(200);
                    // only our callback's low word, explorer may add hover messages
                    let events: Vec<isize> = GOT.lock().unwrap().iter().map(|&(_, l)| if version == 4 { l & 0xffff } else { l }).collect();
                    results.push((action, sent.is_ok(), events));
                }
                let _ = Shell_NotifyIconW(NIM_DELETE, &d);
                pump(300);
                println!("TRAY own v{version}: {results:?}");
                let e = found.expect("our icon is not in the toolbars");
                assert_eq!((e.version, e.uid, e.msg), (version, 42, CALLBACK));
                assert!(results[0].2.contains(&(WM_LBUTTONUP as isize)) && results[1].2.contains(&(WM_RBUTTONUP as isize)));
                assert!(entries().unwrap().iter().all(|e| e.hwnd != hwnd.0 as isize), "test icon left behind");
            }
            let _ = DestroyWindow(hwnd);
        }
    }

    struct Seen {
        pid: u32,
        menu: Option<HWND>,
        windows: Vec<isize>,
    }

    unsafe extern "system" fn of_process(h: HWND, l: LPARAM) -> windows::core::BOOL {
        let seen = &mut *(l.0 as *mut Seen);
        let mut pid = 0;
        GetWindowThreadProcessId(h, Some(&mut pid));
        if pid == seen.pid && IsWindowVisible(h).as_bool() {
            let mut class = [0u16; 16];
            let n = GetClassNameW(h, &mut class) as usize;
            if String::from_utf16_lossy(&class[..n]) == "#32768" {
                seen.menu = Some(h);
            }
            seen.windows.push(h.0 as isize);
        }
        true.into()
    }

    fn windows_of(pid: u32) -> Seen {
        let mut seen = Seen { pid, menu: None, windows: Vec::new() };
        unsafe {
            let _ = EnumWindows(Some(of_process), LPARAM(&mut seen as *mut _ as isize));
        }
        seen
    }

    #[test]
    #[ignore = "reads this PC's tray"]
    fn tray_native_list() {
        for i in list().expect("no classic tray") {
            println!("TRAY icon {:?} picture={}", i.title, i.icon.is_some());
        }
    }

    fn shown() -> Vec<(isize, String)> {
        unsafe extern "system" fn each(h: HWND, l: LPARAM) -> windows::core::BOOL {
            let out = &mut *(l.0 as *mut Vec<(isize, String)>);
            let mut cloaked = 0u32;
            let _ = windows::Win32::Graphics::Dwm::DwmGetWindowAttribute(h, windows::Win32::Graphics::Dwm::DWMWA_CLOAKED, &mut cloaked as *mut _ as _, 4);
            if IsWindowVisible(h).as_bool() && cloaked == 0 {
                let mut class = [0u16; 80];
                let n = GetClassNameW(h, &mut class) as usize;
                let mut r = windows::Win32::Foundation::RECT::default();
                let _ = GetWindowRect(h, &mut r);
                let mut pid = 0;
                GetWindowThreadProcessId(h, Some(&mut pid));
                out.push((h.0 as isize, format!("{} {} [{},{} {}x{}]", String::from_utf16_lossy(&class[..n]), crate::audio::process_name(pid).unwrap_or_default(), r.left, r.top, r.right - r.left, r.bottom - r.top)));
            }
            true.into()
        }
        let mut v = Vec::new();
        unsafe {
            // FindWindowEx also sees the shell's flyouts, which EnumWindows leaves out
            let mut h = HWND::default();
            while let Ok(next) = FindWindowExW(None, Some(h), None, None) {
                h = next;
                let _ = each(h, LPARAM(&mut v as *mut _ as isize));
            }
            let fg = GetForegroundWindow();
            let mut class = [0u16; 80];
            let n = GetClassNameW(fg, &mut class) as usize;
            println!("NET foreground {}", String::from_utf16_lossy(&class[..n]));
        }
        v
    }

    /// Opens what the taskbar's network icon opens, reports the window, closes it.
    #[test]
    #[ignore = "opens the network flyout for a moment"]
    fn tray_native_network() {
        println!("NET state {:?}", crate::net::tray().net);
        let e = entries().unwrap().into_iter().find(|e| {
            let mut class = [0u16; 40];
            let n = unsafe { GetClassNameW(HWND(e.hwnd as _), &mut class) } as usize;
            String::from_utf16_lossy(&class[..n]) == "SIBNetworkIcon"
        }).expect("no network icon");
        println!("NET icon version={} tip={:?}", e.version, e.tip);
        let before = shown();
        println!("NET picture {}", network().and_then(|i| i.icon).unwrap_or_default());
        click(e.hwnd, e.uid, "left").unwrap();
        std::thread::sleep(Duration::from_millis(2000));
        let new: Vec<_> = shown().into_iter().filter(|w| !before.contains(w)).collect();
        for (h, what) in &new {
            println!("NET opened 0x{h:x} {what}");
        }
        for (h, _) in &new {
            unsafe {
                let _ = PostMessageW(Some(HWND(*h as _)), WM_KEYDOWN, WPARAM(0x1B), LPARAM(0));
                let _ = PostMessageW(Some(HWND(*h as _)), WM_ACTIVATE, WPARAM(0), LPARAM(0));
            }
        }
        std::thread::sleep(Duration::from_millis(700));
        for w in shown().into_iter().filter(|w| !before.contains(w)) {
            println!("NET still open 0x{:x} {}", w.0, w.1);
        }
    }

    /// Right and left click on the running Brim's own icon: its menu opens (and
    /// is closed again), then its settings window.
    #[test]
    #[ignore = "opens the running Brim's tray menu and settings"]
    fn tray_native_brim_icon() {
        let (icon, pid) = list().unwrap().into_iter()
            .map(|i| { let pid = owner_pid(i.hwnd); (i, pid) })
            .find(|(_, pid)| crate::audio::process_name(*pid).is_some_and(|n| n.eq_ignore_ascii_case("brim")))
            .expect("Brim is not running");
        click(icon.hwnd, icon.uid, "right").unwrap();
        std::thread::sleep(Duration::from_millis(700));
        let menu = windows_of(pid).menu;
        println!("TRAY brim right click: menu open={}", menu.is_some());
        if let Some(menu) = menu {
            unsafe {
                let _ = PostMessageW(Some(HWND(icon.hwnd as _)), WM_CANCELMODE, WPARAM(0), LPARAM(0));
                std::thread::sleep(Duration::from_millis(400));
                if windows_of(pid).menu.is_some() {
                    let _ = PostMessageW(Some(menu), WM_KEYDOWN, WPARAM(0x1B), LPARAM(0));
                    std::thread::sleep(Duration::from_millis(400));
                }
            }
            println!("TRAY brim menu closed again={}", windows_of(pid).menu.is_none());
        }
        let before = windows_of(pid).windows;
        click(icon.hwnd, icon.uid, "left").unwrap();
        std::thread::sleep(Duration::from_millis(2500));
        let new: Vec<isize> = windows_of(pid).windows.into_iter().filter(|w| !before.contains(w)).collect();
        println!("TRAY brim left click: new windows={}", new.len());
        for w in new {
            let mut title = [0u16; 64];
            let n = unsafe { GetWindowTextW(HWND(w as _), &mut title) } as usize;
            println!("TRAY closing {:?}", String::from_utf16_lossy(&title[..n]));
            unsafe {
                let _ = PostMessageW(Some(HWND(w as _)), WM_CLOSE, WPARAM(0), LPARAM(0));
            }
        }
        assert!(menu.is_some());
    }
}
