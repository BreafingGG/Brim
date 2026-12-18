//! Per-app network usage (WinRT attributed usage) and the dock's tray readings.
use serde::Serialize;
use windows::Foundation::DateTime;
use windows::Networking::Connectivity::{NetworkInformation, NetworkUsageStates, TriStates};

use crate::util::publish;

#[derive(Serialize, Clone)]
pub struct AppUsage {
    pub name: String,
    pub down: u64,
    pub up: u64,
}

/// Windows time: 100 ns ticks since 1601.
fn ticks(ago_secs: u64) -> i64 {
    let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    ((unix.saturating_sub(ago_secs) + 11_644_473_600) * 10_000_000) as i64
}

/// Usage per application over the last `secs`, biggest first.
pub fn usage(secs: u64) -> windows::core::Result<Vec<AppUsage>> {
    let profile = NetworkInformation::GetInternetConnectionProfile()?;
    let states = NetworkUsageStates { Roaming: TriStates::DoNotCare, Shared: TriStates::DoNotCare };
    let list = profile
        .GetAttributedNetworkUsageAsync(DateTime { UniversalTime: ticks(secs) }, DateTime { UniversalTime: ticks(0) }, states)?
        .join()?;
    let mut out = Vec::new();
    for u in list {
        let mut name = u.AttributionName().map(|s| s.to_string()).unwrap_or_default();
        if name.is_empty() {
            name = u.AttributionId().map(|s| s.to_string()).unwrap_or_default();
        }
        let (name, down, up) = (app_name(&name), u.BytesReceived()?, u.BytesSent()?);
        match out.iter_mut().find(|a: &&mut AppUsage| a.name.eq_ignore_ascii_case(&name)) {
            Some(a) => {
                a.down += down;
                a.up += up;
            }
            None => out.push(AppUsage { name, down, up }),
        }
    }
    out.sort_by_key(|u| std::cmp::Reverse(u.down + u.up));
    Ok(out)
}

/// An exe path, a package family name ("Name_publisher") or nothing.
fn app_name(raw: &str) -> String {
    if raw.is_empty() {
        return "System".into();
    }
    if raw.contains('\\') {
        let file = raw.rsplit('\\').next().unwrap_or(raw);
        return file.strip_suffix(".exe").unwrap_or(file).to_string();
    }
    raw.split('_').next().unwrap_or(raw).rsplit('.').next().unwrap_or(raw).to_string()
}

#[derive(Serialize, Clone)]
pub struct Tray {
    /// keyboard language of the foreground window, e.g. "TUR"
    pub lang: Option<String>,
    /// wifi | ethernet | none
    pub net: &'static str,
    /// the taskbar's own network icon, when there is one
    pub icon: Option<crate::trayicons::TrayIcon>,
}

fn language() -> Option<String> {
    use windows::Win32::Globalization::{GetLocaleInfoW, LOCALE_SISO639LANGNAME2};
    use windows::Win32::UI::Input::KeyboardAndMouse::GetKeyboardLayout;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    unsafe {
        let thread = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let id = GetKeyboardLayout(thread).0 as usize as u32 & 0xffff;
        let mut buf = [0u16; 16];
        let n = GetLocaleInfoW(id, LOCALE_SISO639LANGNAME2, Some(&mut buf));
        (n > 1).then(|| String::from_utf16_lossy(&buf[..n as usize - 1]).to_uppercase())
    }
}

pub fn tray() -> Tray {
    let net = match NetworkInformation::GetInternetConnectionProfile() {
        Ok(p) if p.IsWlanConnectionProfile().unwrap_or(false) => "wifi",
        Ok(_) => "ethernet",
        Err(_) => "none",
    };
    Tray { lang: language(), net, icon: crate::trayicons::network() }
}

/// Dock tray readings every 2 s, per-app usage every 30 s.
pub fn run(app: tauri::AppHandle) {
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let mut tick = 0u32;
    let mut current = tray();
    loop {
        if !crate::game_active() {
            // the keyboard language is cheap and should follow at once
            if tick % 5 == 0 {
                current = tray();
            } else {
                current.lang = language();
            }
            publish(&app, "tray", &current);
            if tick % 30 == 0 {
                publish(&app, "netapps", &usage(3600).ok());
            }
            tick += 1;
        }
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
}

#[cfg(test)]
mod tests {
    use super::app_name;

    #[test]
    fn app_names() {
        assert_eq!(app_name("\\device\\harddiskvolume3\\program files\\x\\brave.exe"), "brave");
        assert_eq!(app_name("Microsoft.WindowsStore_8wekyb"), "WindowsStore");
        assert_eq!(app_name(""), "System");
    }
}
