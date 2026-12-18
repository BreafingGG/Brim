//! The Desktop as Brim sees it (read only), and hiding Explorer's own icons.
//! Files are never touched. The icon list view is only hidden with ShowWindow,
//! which does not persist, and is shown again on quit, crash and force-kill.
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use windows::core::{w, BOOL, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::store::data_dir;

#[derive(Serialize, Clone, PartialEq)]
pub struct Item {
    pub path: String,
    pub name: String,
    pub kind: &'static str,
    /// file id, so a rename can be told from a delete and add
    pub id: String,
}

#[derive(Serialize, Clone)]
pub struct Listing {
    pub dirs: Vec<String>,
    pub items: Vec<Item>,
}

fn file_id(path: &Path) -> String {
    unsafe {
        let Ok(h) = CreateFileW(
            &HSTRING::from(path.as_os_str()),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            None,
        ) else {
            return String::new();
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        let ok = GetFileInformationByHandle(h, &mut info).is_ok();
        let _ = CloseHandle(h);
        if !ok {
            return String::new();
        }
        format!("{:x}-{:x}{:08x}", info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow)
    }
}

const ADVANCED: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced");

fn dword(key: PCWSTR, name: &str) -> Option<u32> {
    let (mut value, mut size) = (0u32, 4u32);
    let read = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, key, &HSTRING::from(name), RRF_RT_REG_DWORD, None, Some(&mut value as *mut _ as _), Some(&mut size))
    };
    read.is_ok().then_some(value)
}

/// Top level of each folder, without the files Explorer would not show. None when a folder cannot be
/// read, so a passing error never removes tiles.
pub fn files_in(dirs: &[PathBuf]) -> Option<Vec<Item>> {
    let mut out = Vec::new();
    let show_hidden = dword(ADVANCED, "Hidden") == Some(1);
    let show_system = dword(ADVANCED, "ShowSuperHidden") == Some(1);
    for dir in dirs {
        for entry in std::fs::read_dir(dir).ok()? {
            let entry = entry.ok()?;
            let Ok(meta) = entry.metadata() else { continue };
            let attrs = meta.file_attributes();
            let hidden = attrs & FILE_ATTRIBUTE_HIDDEN.0 != 0;
            let protected = hidden && attrs & FILE_ATTRIBUTE_SYSTEM.0 != 0;
            if (hidden && !show_hidden) || (protected && !show_system) || entry.file_name() == "desktop.ini" {
                continue;
            }
            let path = entry.path();
            let info = crate::shell::path_info(&path.to_string_lossy());
            out.push(Item { path: info.path, name: info.name, kind: info.kind, id: file_id(&path) });
        }
    }
    Some(out)
}

/// Desktop icons that are not files: shown when the user has them switched on.
fn system_items() -> Vec<Item> {
    let user = std::env::var("USERNAME").unwrap_or_else(|_| "Home".into());
    let all = [
        ("{20D04FE0-3AEA-1069-A2D8-08002B30309D}", "This PC".to_string()),
        ("{59031a47-3f72-44a7-89c5-5595fe6b30ee}", user),
        ("{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}", "Network".to_string()),
        ("{5399E694-6CE5-4D6C-8FCE-1D8870FDCBA0}", "Control Panel".to_string()),
    ];
    let key = w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel");
    all.into_iter()
        .filter(|(clsid, _)| dword(key, clsid) == Some(0))
        .map(|(clsid, name)| Item { path: format!("shell:::{clsid}"), name, kind: "system", id: String::new() })
        .collect()
}

fn test_dir() -> Option<PathBuf> {
    // testing: watch a temporary folder instead of the real Desktop
    std::env::var_os("BRIM_DESKTOP_DIR").map(PathBuf::from)
}

pub fn watched_dirs() -> Vec<PathBuf> {
    test_dir().map(|d| vec![d]).unwrap_or_else(crate::shell::desktop_dirs)
}

pub fn listing() -> Option<Listing> {
    let test = test_dir();
    let dirs = watched_dirs();
    let mut items = vec![Item { path: crate::shell::RECYCLE_BIN.into(), name: "Recycle Bin".into(), kind: "recycle", id: String::new() }];
    if test.is_none() {
        items.extend(system_items());
    }
    items.extend(files_in(&dirs)?);
    Some(Listing { dirs: dirs.iter().map(|d| d.to_string_lossy().into_owned()).collect(), items })
}

// ---- Explorer's icon list view ----

static SYNCED: Mutex<Option<Instant>> = Mutex::new(None);
static EXITING: AtomicBool = AtomicBool::new(false);

/// Brim's own icons are on screen and up to date.
pub fn synced() {
    *SYNCED.lock().unwrap() = Some(Instant::now());
}

pub fn recently_synced() -> bool {
    SYNCED.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_secs(15))
}

fn marker() -> PathBuf {
    data_dir().join("icons.dirty")
}

unsafe extern "system" fn find_view(hwnd: HWND, l: LPARAM) -> BOOL {
    if let Ok(view) = FindWindowExW(Some(hwnd), None, w!("SHELLDLL_DefView"), PCWSTR::null()) {
        if let Ok(list) = FindWindowExW(Some(view), None, w!("SysListView32"), PCWSTR::null()) {
            *(l.0 as *mut Option<HWND>) = Some(list);
            return false.into();
        }
    }
    true.into()
}

/// Under Progman, or under a WorkerW when the wallpaper slideshow is on.
fn list_view() -> Option<HWND> {
    // searching every top-level window twice a second is not free: remember it
    static LAST: AtomicIsize = AtomicIsize::new(0);
    let last = HWND(LAST.load(Ordering::Relaxed) as _);
    let mut class = [0u16; 16];
    let n = unsafe { GetClassNameW(last, &mut class) } as usize;
    if String::from_utf16_lossy(&class[..n]) == "SysListView32" {
        return Some(last);
    }
    let mut found: Option<HWND> = None;
    unsafe {
        let _ = EnumWindows(Some(find_view), LPARAM(&mut found as *mut _ as isize));
    }
    LAST.store(found.map_or(0, |h| h.0 as isize), Ordering::Relaxed);
    found
}

/// Called twice a second, which also covers Explorer re-showing its icons or
/// restarting with new windows.
pub fn enforce(hide: bool) {
    if EXITING.load(Ordering::SeqCst) {
        return;
    }
    if !hide {
        return restore();
    }
    let Some(list) = list_view() else { return };
    unsafe {
        // hidden by the user themselves: leave it, and do not "restore" it later
        if IsWindowVisible(list).as_bool() {
            // failsafes first, change second
            if std::fs::write(marker(), "hidden").is_err() {
                return;
            }
            crate::taskbar::start_watchdog();
            let _ = ShowWindow(list, SW_HIDE);
        }
    }
}

/// Shows the icons again if Brim hid them.
pub fn restore() {
    if !marker().exists() {
        return;
    }
    if let Some(list) = list_view() {
        unsafe {
            let _ = ShowWindow(list, SW_SHOWNA);
        }
        let _ = std::fs::remove_file(marker());
    }
}

/// Restore for good: nothing may hide them again in this process.
pub fn shutdown() {
    EXITING.store(true, Ordering::SeqCst);
    restore();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_listing_follows_add_rename_and_delete() {
        let dir = std::env::temp_dir().join(format!("brim-desk-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let dirs = [dir.clone()];
        std::fs::write(dir.join("a.txt"), b"x").unwrap();
        let first = files_in(&dirs).unwrap();
        std::fs::rename(dir.join("a.txt"), dir.join("b.txt")).unwrap();
        let renamed = files_in(&dirs).unwrap();
        std::fs::remove_file(dir.join("b.txt")).unwrap();
        let empty = files_in(&dirs).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!((first.len(), renamed.len(), empty.len()), (1, 1, 0));
        assert!(!first[0].id.is_empty() && first[0].id == renamed[0].id);
        assert_eq!(renamed[0].name, "b.txt");
        assert!(files_in(&dirs).is_none());
    }
}
