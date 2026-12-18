use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};

/// Last value of each backend topic, so a new window can ask for it.
pub static CACHE: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(Default::default);

/// Stores `value` under `topic` and emits it, only when it changed.
pub fn publish<T: Serialize>(app: &AppHandle, topic: &str, value: &T) {
    let v = serde_json::to_value(value).unwrap_or(Value::Null);
    {
        let mut map = CACHE.lock().unwrap();
        if map.get(topic) == Some(&v) {
            return;
        }
        map.insert(topic.to_string(), v.clone());
    }
    let _ = app.emit(topic, v);
}

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Tells whether anything changed in a set of folders since the last call.
pub struct Watch(Vec<windows::Win32::Foundation::HANDLE>);

impl Watch {
    pub fn new(dirs: &[std::path::PathBuf], contents_too: bool) -> Watch {
        use windows::Win32::Storage::FileSystem::*;
        let mut filter = FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME | FILE_NOTIFY_CHANGE_ATTRIBUTES;
        if contents_too {
            filter |= FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE;
        }
        Watch(dirs.iter().filter_map(|d| unsafe {
            FindFirstChangeNotificationW(&windows::core::HSTRING::from(d.as_os_str()), false, filter).ok()
        }).collect())
    }

    pub fn changed(&self) -> bool {
        use windows::Win32::Foundation::WAIT_OBJECT_0;
        use windows::Win32::Storage::FileSystem::FindNextChangeNotification;
        use windows::Win32::System::Threading::WaitForSingleObject;
        let mut changed = false;
        for &h in &self.0 {
            unsafe {
                if WaitForSingleObject(h, 0) == WAIT_OBJECT_0 {
                    changed = true;
                    let _ = FindNextChangeNotification(h);
                }
            }
        }
        changed
    }
}

#[cfg(test)]
mod tests {
    use super::Watch;

    #[test]
    fn a_watch_reports_a_change_once() {
        let dir = std::env::temp_dir().join(format!("brim-watch-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let w = Watch::new(std::slice::from_ref(&dir), false);
        assert!(!w.changed());
        std::fs::write(dir.join("a"), b"x").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));
        assert!(w.changed());
        std::thread::sleep(std::time::Duration::from_millis(200));
        w.changed();
        assert!(!w.changed());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
