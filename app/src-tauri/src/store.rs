//! One JSON file of user settings and local data (notes, habits, layout).
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter};

pub struct Store {
    path: PathBuf,
    data: Mutex<Map<String, Value>>,
}

pub fn data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    // testing: keep away from the real settings
    let dir = std::env::var_os("BRIM_DATA_DIR").map(PathBuf::from).unwrap_or_else(|| base.join("dev.brim.desktop"));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

impl Store {
    pub fn load() -> Self {
        let path = data_dir().join("state.json");
        let data = load_from(&path);
        Store { path, data: Mutex::new(data) }
    }

    pub fn get(&self, key: &str) -> Value {
        self.data.lock().unwrap().get(key).cloned().unwrap_or(Value::Null)
    }

    pub fn set(&self, app: &AppHandle, key: &str, value: Value) -> Result<(), String> {
        {
            let mut data = self.data.lock().unwrap();
            data.insert(key.to_string(), value.clone());
            let bytes = serde_json::to_vec_pretty(&*data).map_err(|e| e.to_string())?;
            // write-then-rename so a crash never leaves a half file
            let tmp = self.path.with_extension("tmp");
            std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
            std::fs::rename(&tmp, &self.path).map_err(|e| e.to_string())?;
        }
        let _ = app.emit("store", serde_json::json!({ "key": key, "value": value }));
        Ok(())
    }
}

/// Reads the file. One that cannot be parsed is set aside, never overwritten.
fn load_from(path: &std::path::Path) -> Map<String, Value> {
    let Ok(bytes) = std::fs::read(path) else { return Map::new() };
    match serde_json::from_slice(&bytes) {
        Ok(data) => data,
        Err(e) => {
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let backup = path.with_file_name(format!("state.corrupt-{stamp}.json"));
            eprintln!("[store] unreadable ({e}); kept as {}", backup.display());
            let _ = std::fs::rename(path, backup);
            Map::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::load_from;

    #[test]
    fn a_damaged_file_is_backed_up() {
        let dir = std::env::temp_dir().join(format!("brim-store-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("state.json");
        std::fs::write(&path, b"{ not json").unwrap();
        assert!(load_from(&path).is_empty());
        let names: Vec<String> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(names.len() == 1 && names[0].starts_with("state.corrupt-"), "{names:?}");
    }
}
