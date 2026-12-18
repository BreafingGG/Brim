//! "Start with Windows": the per-user Run key. Task Manager's enable/disable
//! lives in a separate key (StartupApproved) that Brim never touches, so a
//! disable made there stays.
use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::System::Registry::*;

const RUN: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Run");
const NAME: PCWSTR = w!("Brim");

/// Test instances and development builds must not register themselves.
pub fn allowed() -> bool {
    !cfg!(debug_assertions) && std::env::var_os("BRIM_DATA_DIR").is_none() && std::env::var_os("BRIM_DESKTOP_DIR").is_none()
}

/// Makes the entry match the setting. Writes only when something differs.
pub fn sync(on: bool) {
    if !allowed() {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    apply(RUN, NAME, on.then(|| format!("\"{}\"", exe.display())).as_deref());
}

fn read(key: PCWSTR, name: PCWSTR) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut size = size_of_val(&buf) as u32;
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, key, name, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr() as _), Some(&mut size)) };
    r.is_ok().then(|| String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)]))
}

fn apply(key: PCWSTR, name: PCWSTR, command: Option<&str>) {
    if read(key, name).as_deref() == command {
        return;
    }
    let result = unsafe {
        match command {
            Some(c) => {
                let data = HSTRING::from(c);
                RegSetKeyValueW(HKEY_CURRENT_USER, key, name, REG_SZ.0, Some(data.as_ptr() as _), (data.len() as u32 + 1) * 2)
            }
            None => RegDeleteKeyValueW(HKEY_CURRENT_USER, key, name),
        }
    };
    if result.is_err() {
        eprintln!("[autostart] registry: {result:?}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Uses a throwaway key, never the Run key.
    #[test]
    fn entry_is_written_quoted_and_removed() {
        let key = HSTRING::from(format!(r"Software\BrimAutostartTest-{}", std::process::id()));
        let k = PCWSTR(key.as_ptr());
        let command = r#""C:\Some Folder\brim.exe""#;
        apply(k, NAME, Some(command));
        assert_eq!(read(k, NAME).as_deref(), Some(command));
        apply(k, NAME, None);
        assert_eq!(read(k, NAME), None);
        unsafe {
            let _ = RegDeleteKeyW(HKEY_CURRENT_USER, k);
        }
    }
}
