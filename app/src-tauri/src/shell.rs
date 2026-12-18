//! Shell integration: launching, icons, search index, downloads, clipboard,
//! the running-window list for the dock, and the desktop wallpaper.
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use base64::Engine;
use serde::Serialize;
use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{HANDLE, HGLOBAL, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
use windows::Win32::System::Com::*;
use windows::Win32::System::DataExchange::*;
use windows::Win32::System::Memory::*;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::UI::WindowsAndMessaging::*;

fn b64(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

pub fn open(target: &str) -> Result<(), String> {
    let t = HSTRING::from(target);
    let r = unsafe { ShellExecuteW(None, windows::core::w!("open"), &t, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL) };
    if r.0 as isize > 32 {
        Ok(())
    } else {
        Err(format!("Could not open {target}"))
    }
}

pub fn reveal(path: &str) -> Result<(), String> {
    if !Path::new(path).exists() {
        return Err("File not found".into());
    }
    let args = HSTRING::from(format!("/select,\"{path}\""));
    unsafe {
        ShellExecuteW(None, windows::core::w!("open"), windows::core::w!("explorer.exe"), &args, PCWSTR::null(), SW_SHOWNORMAL);
    }
    Ok(())
}

#[derive(Serialize)]
pub struct PathInfo {
    pub path: String,
    pub name: String,
    pub exists: bool,
    pub kind: &'static str,
    pub size: u64,
}

fn kind_of(p: &Path) -> &'static str {
    if p.is_dir() {
        return "folder";
    }
    match p.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref() {
        Some("exe" | "msi" | "bat" | "cmd") => "app",
        Some("lnk" | "url") => "link",
        Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg") => "image",
        Some("mp4" | "mkv" | "mov" | "avi" | "webm") => "video",
        Some("mp3" | "wav" | "flac" | "ogg" | "m4a") => "music",
        Some("zip" | "7z" | "rar" | "tar" | "gz") => "archive",
        _ => "document",
    }
}

pub const RECYCLE_BIN: &str = "shell:RecycleBinFolder";

fn recycle_bin() -> PathInfo {
    PathInfo { path: RECYCLE_BIN.into(), name: "Recycle Bin".into(), exists: true, kind: "recycle", size: 0 }
}

/// Number of items in the Recycle Bin (read only).
pub fn recycle_count() -> Option<i64> {
    let mut info = SHQUERYRBINFO { cbSize: size_of::<SHQUERYRBINFO>() as u32, ..Default::default() };
    unsafe { SHQueryRecycleBinW(PCWSTR::null(), &mut info).ok()? };
    Some(info.i64NumItems)
}

pub fn path_info(path: &str) -> PathInfo {
    if path == RECYCLE_BIN {
        return recycle_bin();
    }
    let p = Path::new(path);
    if path.starts_with(APPS_FOLDER) {
        let name = shell_name(path);
        return PathInfo { path: path.to_string(), exists: name.is_some(), name: name.unwrap_or_else(|| "App".into()), kind: "app", size: 0 };
    }
    let name = if matches!(kind_of(p), "app" | "link") { p.file_stem() } else { p.file_name() }
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string());
    PathInfo {
        path: path.to_string(),
        name,
        exists: path.starts_with("shell:") || p.exists(),
        kind: kind_of(p),
        size: p.metadata().map(|m| m.len()).unwrap_or(0),
    }
}

fn listing(dir: &Path) -> Vec<PathInfo> {
    let mut v = Vec::new();
    walk(dir, 0, &mut v);
    v.truncate(200);
    v.iter().map(|p| path_info(&p.to_string_lossy())).collect()
}

pub fn desktop_dirs() -> Vec<std::path::PathBuf> {
    [&FOLDERID_Desktop, &FOLDERID_PublicDesktop].iter().filter_map(|id| known_folder(id)).collect()
}

/// Files on the user's and the public desktop (read only).
pub fn desktop_items() -> Vec<PathInfo> {
    let files = [&FOLDERID_Desktop, &FOLDERID_PublicDesktop].iter().filter_map(|id| known_folder(id)).flat_map(|d| listing(&d));
    std::iter::once(recycle_bin()).chain(files).collect()
}

pub fn list_dir(path: &str) -> Vec<PathInfo> {
    listing(Path::new(path))
}

/// The shell icon of a file as a PNG data URL.
pub fn icon(path: &str) -> Option<String> {
    static CACHE: Mutex<Option<HashMap<String, Option<String>>>> = Mutex::new(None);
    // the lock also serializes the shell calls: run side by side, some come back empty
    let mut guard = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let cache = guard.get_or_insert_with(HashMap::new);
    if let Some(v) = cache.get(path) {
        return v.clone();
    }
    let v = load_icon(path);
    // a failure is not remembered, so it can be tried again
    if v.is_some() {
        cache.insert(path.to_string(), v.clone());
    }
    v
}

fn load_icon(path: &str) -> Option<String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let w = HSTRING::from(path);
        let mut info = SHFILEINFOW::default();
        let size = size_of::<SHFILEINFOW>() as u32;
        let ok = if path.starts_with(APPS_FOLDER) {
            // shell items have no file path: go through their id list
            let mut pidl = std::ptr::null_mut();
            SHParseDisplayName(&w, None, &mut pidl, 0, None).ok()?;
            let ok = SHGetFileInfoW(PCWSTR(pidl as _), FILE_FLAGS_AND_ATTRIBUTES(0), Some(&mut info), size, SHGFI_ICON | SHGFI_LARGEICON | SHGFI_PIDL);
            CoTaskMemFree(Some(pidl as _));
            ok
        } else {
            SHGetFileInfoW(&w, FILE_FLAGS_AND_ATTRIBUTES(0), Some(&mut info), size, SHGFI_ICON | SHGFI_LARGEICON)
        };
        if ok == 0 || info.hIcon.is_invalid() {
            return None;
        }
        let png = icon_png(info.hIcon);
        let _ = DestroyIcon(info.hIcon);
        png.map(|p| b64("image/png", &p))
    }
}

/// A picture of an icon handle owned by any process.
pub fn handle_icon(handle: u64) -> Option<String> {
    let icon = HICON(handle as usize as _);
    unsafe { icon_png(icon).or_else(|| drawn_png(icon)) }.map(|p| b64("image/png", &p))
}

/// For icons without a colour bitmap: draw it on black and on white, and the
/// difference between the two is its transparency.
unsafe fn drawn_png(icon: HICON) -> Option<Vec<u8>> {
    const S: i32 = 32;
    let dc = CreateCompatibleDC(None);
    let mut bi = BITMAPINFO::default();
    bi.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: S, biHeight: -S, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() };
    let mut bits = std::ptr::null_mut();
    let result = CreateDIBSection(Some(dc), &bi, DIB_RGB_COLORS, &mut bits, None, 0).ok().and_then(|bitmap| {
        let old = SelectObject(dc, bitmap.into());
        let len = (S * S * 4) as usize;
        let draw = |fill: u8| {
            std::ptr::write_bytes(bits as *mut u8, fill, len);
            DrawIconEx(dc, 0, 0, icon, S, S, 0, None, DI_NORMAL).ok()?;
            let _ = GdiFlush();
            Some(std::slice::from_raw_parts(bits as *const u8, len).to_vec())
        };
        let pair = draw(0).zip(draw(255));
        SelectObject(dc, old);
        let _ = DeleteObject(bitmap.into());
        pair
    });
    let _ = DeleteDC(dc);
    let (black, white) = result?;
    let px: Vec<u8> = black.chunks(4).zip(white.chunks(4)).flat_map(|(b, w)| {
        let a = 255 - w[1].saturating_sub(b[1]);
        let un = |c: u8| if a == 0 { 0 } else { (c as u32 * 255 / a as u32).min(255) as u8 };
        [un(b[2]), un(b[1]), un(b[0]), a]
    }).collect();
    if px.chunks(4).all(|c| c[3] == 0) {
        return None;
    }
    let mut out = Vec::new();
    let mut enc = png::Encoder::new(&mut out, S as u32, S as u32);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header().ok()?.write_image_data(&px).ok()?;
    Some(out)
}

unsafe fn icon_png(icon: HICON) -> Option<Vec<u8>> {
    let mut ii = ICONINFO::default();
    GetIconInfo(icon, &mut ii).ok()?;
    let result = (|| {
        let mut bm = BITMAP::default();
        if GetObjectW(ii.hbmColor.into(), size_of::<BITMAP>() as i32, Some(&mut bm as *mut _ as _)) == 0 {
            return None;
        }
        let (w, h) = (bm.bmWidth, bm.bmHeight);
        let mut bi = BITMAPINFO::default();
        bi.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };
        let mut px = vec![0u8; (w * h * 4) as usize];
        let dc = GetDC(None);
        let lines = GetDIBits(dc, ii.hbmColor, 0, h as u32, Some(px.as_mut_ptr() as _), &mut bi, DIB_RGB_COLORS);
        ReleaseDC(None, dc);
        if lines == 0 {
            return None;
        }
        let has_alpha = px.chunks(4).any(|c| c[3] != 0);
        for c in px.chunks_mut(4) {
            c.swap(0, 2);
            if !has_alpha {
                c[3] = 255;
            }
        }
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().ok()?.write_image_data(&px).ok()?;
        Some(out)
    })();
    let _ = DeleteObject(ii.hbmColor.into());
    let _ = DeleteObject(ii.hbmMask.into());
    result
}

fn known_folder(id: &windows::core::GUID) -> Option<PathBuf> {
    unsafe {
        let p: PWSTR = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let s = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as _));
        s.map(PathBuf::from)
    }
}

fn walk(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if out.len() > 6000 {
            return;
        }
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name == "desktop.ini" || name == "node_modules" {
            continue;
        }
        if p.is_dir() {
            out.push(p.clone());
            if depth > 0 {
                walk(&p, depth - 1, out);
            }
        } else {
            out.push(p);
        }
    }
}

#[derive(Serialize)]
pub struct Found {
    pub path: String,
    pub name: String,
    pub group: &'static str,
}

pub fn search(query: &str) -> Vec<Found> {
    static INDEX: Mutex<Option<(SystemTime, Vec<(String, String, &'static str)>)>> = Mutex::new(None);
    let mut guard = INDEX.lock().unwrap();
    let stale = guard.as_ref().is_none_or(|g| g.0.elapsed().map(|e| e.as_secs() > 120).unwrap_or(true));
    if stale {
        let mut items = Vec::new();
        for id in [&FOLDERID_Programs, &FOLDERID_CommonPrograms] {
            let mut v = Vec::new();
            if let Some(d) = known_folder(id) {
                walk(&d, 3, &mut v);
            }
            for p in v {
                if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk")) {
                    let name = p.file_stem().unwrap_or_default().to_string_lossy().into_owned();
                    items.push((p.to_string_lossy().into_owned(), name, "Apps"));
                }
            }
        }
        for id in [&FOLDERID_Desktop, &FOLDERID_Documents, &FOLDERID_Downloads] {
            let mut v = Vec::new();
            if let Some(d) = known_folder(id) {
                walk(&d, 1, &mut v);
            }
            for p in v {
                let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
                items.push((p.to_string_lossy().into_owned(), name, "Files"));
            }
        }
        for (uri, name) in [
            ("ms-settings:sound", "Sound settings"),
            ("ms-settings:display", "Display settings"),
            ("ms-settings:bluetooth", "Bluetooth & devices"),
            ("ms-settings:network", "Network & internet"),
            ("ms-settings:personalization", "Personalisation"),
            ("ms-settings:appsfeatures", "Installed apps"),
            ("ms-settings:powersleep", "Power & battery"),
            ("ms-settings:windowsupdate", "Windows Update"),
        ] {
            items.push((uri.to_string(), name.to_string(), "Settings"));
        }
        *guard = Some((SystemTime::now(), items));
    }
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let mut count: HashMap<&str, usize> = HashMap::new();
    let mut hits: Vec<&(String, String, &'static str)> =
        guard.as_ref().unwrap().1.iter().filter(|i| i.1.to_lowercase().contains(&q)).collect();
    hits.sort_by_key(|i| (!i.1.to_lowercase().starts_with(&q), i.1.len()));
    let mut out: Vec<Found> = hits
        .into_iter()
        .filter(|i| {
            let n = count.entry(i.2).or_default();
            *n += 1;
            *n <= 5
        })
        .map(|i| Found { path: i.0.clone(), name: i.1.clone(), group: i.2 })
        .collect();
    out.sort_by_key(|f| match f.group {
        "Apps" => 0,
        "Files" => 1,
        _ => 2,
    });
    out
}

#[derive(Serialize, Clone)]
pub struct Download {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub active: bool,
    /// still has a partial suffix: not finished, whether or not it is moving
    pub partial: bool,
    pub modified: u64,
}

/// Newest files of the Downloads folder. A browser's partial file marks an
/// active download; its total size is not knowable, so no percentage.
pub fn downloads_dir() -> Option<PathBuf> {
    known_folder(&FOLDERID_Downloads)
}

pub fn downloads() -> Vec<Download> {
    known_folder(&FOLDERID_Downloads).map(|d| downloads_in(&d)).unwrap_or_default()
}

/// The readable name of a partial file, without the browser's scratch tokens.
fn partial_name(name: &str, suffix: &str) -> String {
    let base = &name[..name.len() - suffix.len()];
    if base.starts_with("Unconfirmed ") {
        return "Download".into();
    }
    // Firefox: "name.Ab3x.ext.part"
    if suffix == ".part" {
        let mut parts: Vec<&str> = base.split('.').collect();
        if parts.len() >= 3 {
            let t = parts[parts.len() - 2];
            let random = (4..=8).contains(&t.len())
                && t.chars().all(|c| c.is_ascii_alphanumeric())
                && t.chars().any(|c| c.is_ascii_alphabetic())
                && t.chars().any(|c| c.is_ascii_digit());
            if random {
                parts.remove(parts.len() - 2);
                return parts.join(".");
            }
        }
    }
    base.to_string()
}

fn downloads_in(dir: &Path) -> Vec<Download> {
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<Download> = rd
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let name = e.file_name().to_string_lossy().into_owned();
            if !m.is_file() || name == "desktop.ini" || name.ends_with(".tmp") {
                return None;
            }
            let lower = name.to_lowercase();
            let partial = [".crdownload", ".part", ".partial", ".opdownload"].iter().find(|x| lower.ends_with(**x));
            let modified = m.modified().ok()?.duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs();
            let age = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs().saturating_sub(modified);
            Some(Download {
                path: e.path().to_string_lossy().into_owned(),
                size: m.len(),
                // an abandoned partial file is not an active download
                active: partial.is_some() && age < 30,
                partial: partial.is_some(),
                modified,
                name: match partial {
                    Some(x) => partial_name(&name, x),
                    None => name,
                },
            })
        })
        .collect();
    v.sort_by(|a, b| b.active.cmp(&a.active).then(b.modified.cmp(&a.modified)));
    v.truncate(5);
    v
}

// ---- clipboard (text only, kept in memory only) ----

/// Longer copies are not kept: a cut copy must never be pasted back.
const CLIP_MAX: usize = 1_000_000;

#[derive(Serialize, Clone)]
pub struct Clip {
    pub id: u64,
    pub text: String,
    /// character count of an entry that was too large to keep
    pub skipped: Option<usize>,
    pub pinned: bool,
    pub at: u64,
}

static CLIPS: Mutex<Vec<Clip>> = Mutex::new(Vec::new());
const CF_UNICODE: u32 = 13;

unsafe fn read_clipboard_text() -> Option<Result<String, usize>> {
    // Password managers mark content that must not be kept.
    let excluded = RegisterClipboardFormatW(windows::core::w!("ExcludeClipboardContentFromMonitorProcessing"));
    if IsClipboardFormatAvailable(excluded).is_ok() {
        return None;
    }
    let history = RegisterClipboardFormatW(windows::core::w!("CanIncludeInClipboardHistory"));
    OpenClipboard(None).ok()?;
    let text = (|| {
        if let Ok(h) = GetClipboardData(history) {
            let p = GlobalLock(HGLOBAL(h.0)) as *const u32;
            let deny = !p.is_null() && *p == 0;
            let _ = GlobalUnlock(HGLOBAL(h.0));
            if deny {
                return None;
            }
        }
        let h = GetClipboardData(CF_UNICODE).ok()?;
        let p = GlobalLock(HGLOBAL(h.0)) as *const u16;
        if p.is_null() {
            return None;
        }
        let max = GlobalSize(HGLOBAL(h.0)) / 2;
        let slice = std::slice::from_raw_parts(p, max);
        let len = slice.iter().position(|c| *c == 0).unwrap_or(slice.len());
        let kept = if len > CLIP_MAX { Err(len) } else { Ok(String::from_utf16_lossy(&slice[..len])) };
        let _ = GlobalUnlock(HGLOBAL(h.0));
        Some(kept)
    })();
    let _ = CloseClipboard();
    text
}

/// Returns the history when the clipboard changed since `seq`.
pub fn poll_clipboard(seq: &mut u32) -> Option<Vec<Clip>> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let now = unsafe { GetClipboardSequenceNumber() };
    if *seq == now {
        return None;
    }
    let first = *seq == 0;
    *seq = now;
    if first {
        // only what is copied while Brim runs
        return Some(clips());
    }
    let (text, skipped) = match unsafe { read_clipboard_text() }? {
        Ok(t) => (t, None),
        Err(n) => (format!("Too large to keep ({n} characters)"), Some(n)),
    };
    if text.trim().is_empty() {
        return None;
    }
    let mut list = CLIPS.lock().unwrap();
    let pinned = list.iter().find(|c| c.text == text).is_some_and(|c| c.pinned);
    list.retain(|c| c.text != text);
    let at = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    list.insert(0, Clip { id: NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed), text, skipped, pinned, at });
    while list.len() > 50 {
        match list.iter().rposition(|c| !c.pinned) {
            Some(i) => {
                list.remove(i);
            }
            None => break,
        }
    }
    Some(list.clone())
}

pub fn clips() -> Vec<Clip> {
    CLIPS.lock().unwrap().clone()
}

pub fn clip_edit(id: u64, action: &str) -> Result<Vec<Clip>, String> {
    let mut list = CLIPS.lock().unwrap();
    match action {
        "delete" => list.retain(|c| c.id != id),
        "pin" => {
            if let Some(c) = list.iter_mut().find(|c| c.id == id) {
                c.pinned = !c.pinned;
            }
        }
        "copy" => {
            let text = list.iter().find(|c| c.id == id && c.skipped.is_none()).map(|c| c.text.clone()).ok_or("Not kept")?;
            drop(list);
            write_clipboard(&text)?;
            return Ok(clips());
        }
        _ => return Err("Unknown action".into()),
    }
    Ok(list.clone())
}

fn write_clipboard(text: &str) -> Result<(), String> {
    let w = crate::util::wide(text);
    unsafe {
        OpenClipboard(None).map_err(|e| e.to_string())?;
        let r = (|| {
            EmptyClipboard()?;
            let h = GlobalAlloc(GMEM_MOVEABLE, w.len() * 2)?;
            let p = GlobalLock(h) as *mut u16;
            std::ptr::copy_nonoverlapping(w.as_ptr(), p, w.len());
            let _ = GlobalUnlock(h);
            SetClipboardData(CF_UNICODE, Some(HANDLE(h.0)))?;
            windows::core::Result::Ok(())
        })();
        let _ = CloseClipboard();
        r.map_err(|e| e.to_string())
    }
}

// ---- running windows (dock) ----

#[derive(Serialize, Clone)]
pub struct AppWindow {
    pub hwnd: isize,
    pub title: String,
    pub path: Option<String>,
    pub active: bool,
    /// what to pin and relaunch: the exe, or shell:AppsFolder\<id> for packaged apps
    pub id: Option<String>,
}

unsafe extern "system" fn collect(hwnd: HWND, l: LPARAM) -> BOOL {
    let out = &mut *(l.0 as *mut Vec<AppWindow>);
    if !IsWindowVisible(hwnd).as_bool() {
        return true.into();
    }
    let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
    let owned = GetWindow(hwnd, GW_OWNER).is_ok_and(|o| !o.is_invalid());
    if ex & WS_EX_TOOLWINDOW.0 != 0 || (owned && ex & WS_EX_APPWINDOW.0 == 0) || ex & WS_EX_NOACTIVATE.0 != 0 {
        return true.into();
    }
    let mut cloaked = 0u32;
    let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut _ as _, 4);
    if cloaked != 0 {
        return true.into();
    }
    let mut buf = [0u16; 256];
    let n = GetWindowTextW(hwnd, &mut buf);
    if n == 0 {
        return true.into();
    }
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid != std::process::id() {
        let path = crate::audio::process_path(pid);
        out.push(AppWindow {
            id: packaged_id(hwnd, pid).map(|id| format!("{APPS_FOLDER}{id}")).or_else(|| path.clone()),
            hwnd: hwnd.0 as isize,
            title: String::from_utf16_lossy(&buf[..n as usize]),
            path,
            active: GetForegroundWindow() == hwnd,
        });
    }
    true.into()
}

const APPS_FOLDER: &str = "shell:AppsFolder\\";

/// The app id of a Store or packaged app. Their exe cannot be started directly.
fn packaged_id(hwnd: HWND, pid: u32) -> Option<String> {
    unsafe {
        // UWP windows belong to a host process but carry the id themselves
        let from_window = SHGetPropertyStoreForWindow::<IPropertyStore>(hwnd)
            .and_then(|s| s.GetValue(&PKEY_AppUserModel_ID))
            .ok()
            .map(|v| v.to_string())
            .filter(|id| id.contains('!'));
        if from_window.is_some() {
            return from_window;
        }
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 256];
        let mut len = buf.len() as u32;
        let r = GetApplicationUserModelId(h, &mut len, Some(PWSTR(buf.as_mut_ptr())));
        let _ = CloseHandle(h);
        (r.0 == 0 && len > 1).then(|| String::from_utf16_lossy(&buf[..len as usize - 1]))
    }
}

/// Asks windows to close, as the taskbar does; apps may prompt to save.
pub fn close_windows(hwnds: &[isize]) {
    for h in hwnds {
        unsafe {
            let _ = PostMessageW(Some(HWND(*h as _)), WM_CLOSE, Default::default(), Default::default());
        }
    }
}

/// The name Explorer shows for a shell: item.
fn shell_name(path: &str) -> Option<String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None).ok()?;
        let p = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
        let name = p.to_string().ok();
        CoTaskMemFree(Some(p.0 as _));
        name
    }
}

pub fn app_windows() -> Vec<AppWindow> {
    let mut v: Vec<AppWindow> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut v as *mut _ as isize));
    }
    // z-order changes all the time; keep a stable order
    v.sort_by_key(|w| w.hwnd);
    v
}

pub fn focus_window(hwnd: isize) {
    let h = HWND(hwnd as _);
    unsafe {
        if !IsWindow(Some(h)).as_bool() {
            return;
        }
        if IsIconic(h).as_bool() {
            let _ = ShowWindow(h, SW_RESTORE);
        } else if GetForegroundWindow() == h {
            let _ = ShowWindow(h, SW_MINIMIZE);
            return;
        }
        let _ = SetForegroundWindow(h);
    }
}

pub fn press_start() {
    let key = |up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: VK_LWIN, dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) }, ..Default::default() },
        },
    };
    unsafe {
        SendInput(&[key(false), key(true)], size_of::<INPUT>() as i32);
    }
}

// ---- wallpaper (for the glass widget theme) ----

#[derive(Serialize)]
pub struct Wallpaper {
    pub image: String,
}

/// Wallpaper image of the monitor whose rectangle starts at (x, y): Wallpaper
/// Engine's preview when it is running (it draws over the Windows wallpaper),
/// else the Windows picture, else the copy Windows keeps of the last one.
pub fn wallpaper(x: i32, y: i32) -> Option<Wallpaper> {
    let (index, path) = windows_wallpaper(x, y)?;
    wallpaper_engine_preview(index)
        .and_then(|p| image_file(&p))
        .or_else(|| image_file(std::path::Path::new(&path)))
        .or_else(|| {
            let appdata = std::env::var_os("APPDATA")?;
            image_file(&std::path::Path::new(&appdata).join(r"Microsoft\Windows\Themes\TranscodedWallpaper"))
        })
}

/// The monitor's number and its picture path ("" for a solid colour).
fn windows_wallpaper(x: i32, y: i32) -> Option<(u32, String)> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let dw: IDesktopWallpaper = CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL).ok()?;
        for i in 0..dw.GetMonitorDevicePathCount().ok()? {
            let Ok(id) = dw.GetMonitorDevicePathAt(i) else { continue };
            let rect: windows::core::Result<RECT> = dw.GetMonitorRECT(PCWSTR(id.0));
            let hit = rect.is_ok_and(|r| r.left == x && r.top == y);
            let path = if hit { dw.GetWallpaper(PCWSTR(id.0)).ok() } else { None };
            CoTaskMemFree(Some(id.0 as _));
            if hit {
                let s = path.map(|p| {
                    let s = p.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(p.0 as _));
                    s
                });
                return Some((i, s.unwrap_or_default()));
            }
        }
        None
    }
}

fn image_file(path: &std::path::Path) -> Option<Wallpaper> {
    let bytes = std::fs::read(path).ok().filter(|b| b.len() < 20_000_000)?;
    Some(Wallpaper { image: b64(image_type(&bytes)?, &bytes) })
}

/// By content: TranscodedWallpaper has no extension.
fn image_type(b: &[u8]) -> Option<&'static str> {
    match b {
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'B', b'M', ..] => Some("image/bmp"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

/// preview.jpg/gif of the wallpaper this user has on monitor `index`.
fn wallpaper_engine_preview(index: u32) -> Option<std::path::PathBuf> {
    let mut sys = sysinfo::System::new().ok()?;
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let exe = sys.processes().values().find_map(|p| {
        let name = p.name().to_string_lossy().to_ascii_lowercase();
        (name == "wallpaper64.exe" || name == "wallpaper32.exe").then(|| p.exe().map(|e| e.to_path_buf()))?
    })?;
    let config: serde_json::Value = serde_json::from_slice(&std::fs::read(exe.parent()?.join("config.json")).ok()?).ok()?;
    let user = std::env::var("USERNAME").ok()?;
    let file = config[&user]["general"]["wallpaperconfig"]["selectedwallpapers"][format!("Monitor{index}")]["file"].as_str()?;
    let dir = std::path::Path::new(file).parent()?;
    ["preview.jpg", "preview.png", "preview.gif"].iter().map(|n| dir.join(n)).find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_types_are_sniffed() {
        assert_eq!(image_type(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
        assert_eq!(image_type(b"\x89PNG\r\n"), Some("image/png"));
        assert_eq!(image_type(b"text"), None);
    }

    #[test]
    fn partial_names() {
        assert_eq!(partial_name("name.Ab3x.bin.part", ".part"), "name.bin");
        assert_eq!(partial_name("report.2024.pdf.part", ".part"), "report.2024.pdf");
        assert_eq!(partial_name("Unconfirmed 12345.crdownload", ".crdownload"), "Download");
        assert_eq!(partial_name("a.zip.crdownload", ".crdownload"), "a.zip");
    }

    #[test]
    fn a_stalled_partial_file_stays_partial() {
        let dir = std::env::temp_dir().join(format!("brim-dl-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("big.iso.crdownload");
        std::fs::write(&file, b"x").unwrap();
        let old = SystemTime::now() - std::time::Duration::from_secs(120);
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
        let list = downloads_in(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].partial && !list[0].active);
    }
}

#[cfg(test)]
mod pin_tests {
    use super::*;

    #[test]
    #[ignore = "reads this PC's installed apps and open windows"]
    fn packaged_pins_have_a_name_and_icon() {
        let app = r"shell:AppsFolder\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App";
        let info = path_info(app);
        println!("PIN {} exists={} icon={}", info.name, info.exists, icon(app).is_some());
        for w in app_windows() {
            println!("PIN window {:?} -> {:?}", w.path, w.id);
        }
        assert!(info.exists && icon(app).is_some());
    }
}
