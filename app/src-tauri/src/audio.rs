//! Core Audio: devices, default output switching, volume and per-app sessions.
//! Everything runs on one dedicated COM thread.
#![allow(non_snake_case)] // COM method names must match the vtable
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;
use windows::core::{interface, IUnknown, IUnknown_Vtbl, Interface, GUID, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Devices::FunctionDiscovery::{PKEY_Device_EnumeratorName, PKEY_Device_FriendlyName};
use windows::Win32::Foundation::{CloseHandle, PROPERTYKEY};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::StructuredStorage::{PropVariantToStringAlloc, PropVariantToUInt32};
use windows::Win32::System::Com::*;
use windows::Win32::System::Threading::*;

use crate::util::{publish, wide};

// Undocumented, but unchanged since Windows 7. Only SetDefaultEndpoint is used;
// the earlier slots exist to keep the vtable order.
#[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
unsafe trait IPolicyConfig: IUnknown {
    unsafe fn GetMixFormat(&self) -> HRESULT;
    unsafe fn GetDeviceFormat(&self) -> HRESULT;
    unsafe fn ResetDeviceFormat(&self) -> HRESULT;
    unsafe fn SetDeviceFormat(&self) -> HRESULT;
    unsafe fn GetProcessingPeriod(&self) -> HRESULT;
    unsafe fn SetProcessingPeriod(&self) -> HRESULT;
    unsafe fn GetShareMode(&self) -> HRESULT;
    unsafe fn SetShareMode(&self) -> HRESULT;
    unsafe fn GetPropertyValue(&self) -> HRESULT;
    unsafe fn SetPropertyValue(&self) -> HRESULT;
    unsafe fn SetDefaultEndpoint(&self, device_id: PCWSTR, role: ERole) -> HRESULT;
    unsafe fn SetEndpointVisibility(&self) -> HRESULT;
}

const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
const ROLES: [ERole; 3] = [eConsole, eMultimedia, eCommunications];

#[derive(Serialize, Clone)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub detail: String,
    pub kind: &'static str,
    pub is_default: bool,
}

#[derive(Serialize, Clone)]
pub struct Session {
    pub pid: u32,
    pub name: String,
    pub volume: f32,
    pub muted: bool,
}

#[derive(Serialize, Clone, Default)]
pub struct State {
    pub available: bool,
    pub outputs: Vec<Device>,
    pub inputs: Vec<Device>,
    pub volume: Option<f32>,
    pub muted: Option<bool>,
    pub mic_muted: Option<bool>,
    pub sessions: Vec<Session>,
}

pub enum Cmd {
    SetDefault(String, Sender<Result<(), String>>),
    /// switch to the next output (hotkey)
    Cycle,
    Volume(f32),
    Mute(bool),
    MicMute(bool),
    SessionVolume(u32, f32),
    SessionMute(u32, bool),
}

unsafe fn take_string(p: PWSTR) -> String {
    let s = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0 as _));
    s
}

unsafe fn prop_string(d: &IMMDevice, key: &PROPERTYKEY) -> Option<String> {
    let store = d.OpenPropertyStore(STGM_READ).ok()?;
    let v = store.GetValue(key).ok()?;
    PropVariantToStringAlloc(&v).ok().map(|p| take_string(p))
}

unsafe fn form_factor(d: &IMMDevice) -> Option<u32> {
    let store = d.OpenPropertyStore(STGM_READ).ok()?;
    let v = store.GetValue(&PKEY_AudioEndpoint_FormFactor).ok()?;
    PropVariantToUInt32(&v).ok()
}

unsafe fn device_id(d: &IMMDevice) -> Option<String> {
    d.GetId().ok().map(|p| take_string(p))
}

pub fn enumerator() -> windows::core::Result<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}

fn default_id(en: &IMMDeviceEnumerator, flow: EDataFlow, role: ERole) -> Option<String> {
    unsafe { en.GetDefaultAudioEndpoint(flow, role).ok().and_then(|d| device_id(&d)) }
}

pub fn list(en: &IMMDeviceEnumerator, flow: EDataFlow) -> Vec<Device> {
    let mut out = Vec::new();
    unsafe {
        let default = default_id(en, flow, eMultimedia);
        let Ok(col) = en.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE) else { return out };
        for i in 0..col.GetCount().unwrap_or(0) {
            let Ok(d) = col.Item(i) else { continue };
            let Some(id) = device_id(&d) else { continue };
            let full = prop_string(&d, &PKEY_Device_FriendlyName).unwrap_or_else(|| "Audio device".into());
            // "Speakers (Realtek Audio)" -> name "Speakers", detail "Realtek Audio"
            let (name, mut detail) = match full.split_once(" (") {
                Some((n, rest)) => (n.to_string(), rest.strip_suffix(')').unwrap_or(rest).to_string()),
                None => (full.clone(), String::new()),
            };
            let bus = prop_string(&d, &PKEY_Device_EnumeratorName).unwrap_or_default();
            let bluetooth = bus.starts_with("BTH");
            if bluetooth {
                detail = format!("Bluetooth · {detail}");
            }
            // EndpointFormFactor values from mmdeviceapi.h
            let kind = match form_factor(&d) {
                Some(3) => "headphones",
                Some(5) | Some(6) => "headset",
                Some(9) => "monitor",
                Some(4) => "mic",
                Some(8) => "digital",
                _ if bluetooth => "bluetooth",
                _ => "speakers",
            };
            let is_default = default.as_deref() == Some(id.as_str());
            out.push(Device { id, name, detail, kind, is_default });
        }
    }
    out
}

fn endpoint_volume(en: &IMMDeviceEnumerator, flow: EDataFlow) -> Option<IAudioEndpointVolume> {
    unsafe { en.GetDefaultAudioEndpoint(flow, eMultimedia).ok()?.Activate(CLSCTX_ALL, None).ok() }
}

pub fn process_name(pid: u32) -> Option<String> {
    let path = process_path(pid)?;
    std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned())
}

pub fn process_path(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let r = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(h);
        r.ok()?;
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// Audio sessions of the default output, as (pid, volume control).
fn sessions(en: &IMMDeviceEnumerator) -> Vec<(u32, ISimpleAudioVolume)> {
    let mut out = Vec::new();
    unsafe {
        let Ok(dev) = en.GetDefaultAudioEndpoint(eRender, eMultimedia) else { return out };
        let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { return out };
        let Ok(list) = mgr.GetSessionEnumerator() else { return out };
        for i in 0..list.GetCount().unwrap_or(0) {
            let Ok(ctl) = list.GetSession(i) else { continue };
            let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
            if ctl2.IsSystemSoundsSession() == windows::Win32::Foundation::S_OK {
                continue;
            }
            if ctl.GetState().map(|s| s == AudioSessionStateExpired).unwrap_or(true) {
                continue;
            }
            let Ok(pid) = ctl2.GetProcessId() else { continue };
            if let Ok(vol) = ctl.cast::<ISimpleAudioVolume>() {
                out.push((pid, vol));
            }
        }
    }
    out
}

pub fn read_state(en: &IMMDeviceEnumerator) -> State {
    let out_vol = endpoint_volume(en, eRender);
    let in_vol = endpoint_volume(en, eCapture);
    let mut apps: Vec<Session> = Vec::new();
    for (pid, v) in sessions(en) {
        let name = process_name(pid).unwrap_or_else(|| format!("Process {pid}"));
        if apps.iter().any(|a| a.name == name) {
            continue;
        }
        unsafe {
            apps.push(Session {
                pid,
                name,
                volume: v.GetMasterVolume().unwrap_or(0.0),
                muted: v.GetMute().map(|b| b.as_bool()).unwrap_or(false),
            });
        }
    }
    unsafe {
        State {
            available: true,
            outputs: list(en, eRender),
            inputs: list(en, eCapture),
            volume: out_vol.as_ref().and_then(|v| v.GetMasterVolumeLevelScalar().ok()).map(|v| (v * 1000.0).round() / 1000.0),
            muted: out_vol.as_ref().and_then(|v| v.GetMute().ok()).map(|b| b.as_bool()),
            mic_muted: in_vol.as_ref().and_then(|v| v.GetMute().ok()).map(|b| b.as_bool()),
            sessions: apps,
        }
    }
}

/// Current default output id for each role (console, multimedia, communications).
pub fn default_ids(en: &IMMDeviceEnumerator) -> [Option<String>; 3] {
    ROLES.map(|r| default_id(en, eRender, r))
}

pub fn set_role(id: &str, role_index: usize) -> Result<(), String> {
    let w = wide(id);
    unsafe {
        let policy: IPolicyConfig = CoCreateInstance(&CLSID_POLICY_CONFIG, None, CLSCTX_ALL)
            .map_err(|e| format!("Output switching unavailable: {e}"))?;
        policy.SetDefaultEndpoint(PCWSTR(w.as_ptr()), ROLES[role_index]).ok().map_err(|e| e.to_string())
    }
}

/// The user's separate "calls" device, if they have one. Windows showing two
/// different defaults sets it; the two matching again on another device clears
/// it. Passing the default output through the calls device keeps it.
fn calls_memory(media: Option<&str>, calls: Option<&str>, remembered: Option<String>, active: bool) -> Option<String> {
    match calls {
        Some(c) if media != Some(c) => match remembered {
            // the remembered device is unplugged: Windows moved calls by itself
            Some(r) if !active => Some(r),
            _ => Some(c.to_string()),
        },
        Some(c) => remembered.filter(|r| r == c || !active),
        None => remembered,
    }
}

fn calls_file() -> std::path::PathBuf {
    crate::store::data_dir().join("calls-device.txt")
}

/// Records the current calls choice; returns it when that device is present.
fn track_calls(en: &IMMDeviceEnumerator) -> Option<String> {
    let [_, media, calls] = default_ids(en);
    let before = std::fs::read_to_string(calls_file()).ok().filter(|s| !s.is_empty());
    let present = list(en, eRender);
    let is_active = |id: &Option<String>| id.as_ref().is_some_and(|i| present.iter().any(|d| &d.id == i));
    let now = calls_memory(media.as_deref(), calls.as_deref(), before.clone(), is_active(&before));
    if now != before {
        let _ = match &now {
            Some(id) => std::fs::write(calls_file(), id),
            None => std::fs::remove_file(calls_file()),
        };
    }
    let usable = is_active(&now);
    now.filter(|_| usable)
}

/// Makes `id` the default output. A separate calls device is never moved.
pub fn set_default(en: &IMMDeviceEnumerator, id: &str) -> Result<(), String> {
    let roles = if track_calls(en).is_some() { 2 } else { 3 };
    for i in 0..roles {
        set_role(id, i)?;
    }
    if default_id(en, eRender, eMultimedia).as_deref() != Some(id) {
        return Err("Windows did not switch the device".into());
    }
    Ok(())
}

/// The next output after the current one. With a `pair` (speakers and
/// headphones chosen in settings), toggles between those two.
pub fn next_output(en: &IMMDeviceEnumerator, pair: &[String]) -> Option<String> {
    let all = list(en, eRender);
    let pool: Vec<&Device> = if pair.len() == 2 && pair.iter().all(|p| all.iter().any(|d| &d.id == p)) {
        all.iter().filter(|d| pair.contains(&d.id)).collect()
    } else {
        all.iter().collect()
    };
    let at = pool.iter().position(|d| d.is_default).map(|i| i + 1).unwrap_or(0);
    let next = pool.get(at % pool.len().max(1))?;
    (!next.is_default).then(|| next.id.clone())
}

fn handle(app: &AppHandle, en: &IMMDeviceEnumerator, cmd: Cmd) {
    let nil = std::ptr::null::<GUID>();
    unsafe {
        match cmd {
            Cmd::SetDefault(id, reply) => {
                let _ = reply.send(set_default(en, &id));
            }
            Cmd::Cycle => {
                if let Some(id) = next_output(en, &crate::hotkey_pair(app)) {
                    if let Err(e) = set_default(en, &id) {
                        eprintln!("[audio] {e}");
                    }
                }
            }
            Cmd::Volume(v) => {
                if let Some(e) = endpoint_volume(en, eRender) {
                    let _ = e.SetMasterVolumeLevelScalar(v.clamp(0.0, 1.0), nil);
                }
            }
            Cmd::Mute(m) => {
                if let Some(e) = endpoint_volume(en, eRender) {
                    let _ = e.SetMute(m, nil);
                }
            }
            Cmd::MicMute(m) => {
                if let Some(e) = endpoint_volume(en, eCapture) {
                    let _ = e.SetMute(m, nil);
                }
            }
            Cmd::SessionVolume(pid, v) => apply_to_app(en, pid, |s| {
                let _ = s.SetMasterVolume(v.clamp(0.0, 1.0), nil);
            }),
            Cmd::SessionMute(pid, m) => apply_to_app(en, pid, |s| {
                let _ = s.SetMute(m, nil);
            }),
        }
    }
}

/// Apps such as browsers own several sessions; change all with the same name.
fn apply_to_app(en: &IMMDeviceEnumerator, pid: u32, f: impl Fn(&ISimpleAudioVolume)) {
    let name = process_name(pid);
    for (p, v) in sessions(en) {
        if p == pid || (name.is_some() && process_name(p) == name) {
            f(&v);
        }
    }
}

pub fn run(app: AppHandle, rx: Receiver<Cmd>) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    // at login the audio service can still be starting
    let en = loop {
        match enumerator() {
            Ok(en) => break en,
            Err(_) => {
                publish(&app, "audio", &State::default());
                std::thread::sleep(Duration::from_secs(3));
            }
        }
    };
    // Reading everything costs ~40 ms (devices, names, sessions), so it happens
    // only when the cheap checks see a change, and every few seconds besides.
    let mut roles_seen = [None, None, None];
    let (mut out, mut mic) = (None, None);
    let mut seen = (None, None, None);
    let (mut roles_at, mut read_at): (Option<Instant>, Option<Instant>) = (None, None);
    loop {
        let due = |at: Option<Instant>, secs| at.is_none_or(|t| t.elapsed() >= Duration::from_secs(secs));
        if due(roles_at, 1) {
            roles_at = Some(Instant::now());
            let roles = default_ids(&en);
            if roles != roles_seen || out.is_none() {
                track_calls(&en);
                roles_seen = roles;
                (out, mic) = (endpoint_volume(&en, eRender), endpoint_volume(&en, eCapture));
                read_at = None;
            }
        }
        let now = unsafe {
            (
                out.as_ref().and_then(|v: &IAudioEndpointVolume| v.GetMasterVolumeLevelScalar().ok()),
                out.as_ref().and_then(|v| v.GetMute().ok()).map(|b| b.as_bool()),
                mic.as_ref().and_then(|v: &IAudioEndpointVolume| v.GetMute().ok()).map(|b| b.as_bool()),
            )
        };
        if now != seen || due(read_at, 3) {
            seen = now;
            read_at = Some(Instant::now());
            publish(&app, "audio", &read_state(&en));
        }
        let wait = if crate::game_active() { 2000 } else { 350 };
        match rx.recv_timeout(Duration::from_millis(wait)) {
            Ok(c) => {
                handle(&app, &en, c);
                while let Ok(c) = rx.try_recv() {
                    handle(&app, &en, c);
                }
                (roles_at, read_at) = (None, None);
            }
            Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}

/// Volume and mute of every active endpoint (read only), for test snapshots.
pub fn endpoint_report(en: &IMMDeviceEnumerator) -> Vec<String> {
    let mut out = Vec::new();
    for (flow, tag) in [(eRender, "out"), (eCapture, "in")] {
        for d in list(en, flow) {
            let v: Option<IAudioEndpointVolume> = unsafe {
                en.GetDevice(PCWSTR(wide(&d.id).as_ptr())).ok().and_then(|x| x.Activate(CLSCTX_ALL, None).ok())
            };
            let level = v.as_ref().and_then(|v| unsafe { v.GetMasterVolumeLevelScalar().ok() });
            let muted = v.as_ref().and_then(|v| unsafe { v.GetMute().ok() }).map(|b| b.as_bool());
            out.push(format!("{tag} {} volume={:?} muted={:?}", d.name, level, muted));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::calls_memory;

    fn s(v: &str) -> Option<String> {
        Some(v.to_string())
    }

    #[test]
    fn cycling_through_the_calls_device_keeps_it() {
        // default=monitor, calls=headset
        let m = calls_memory(Some("monitor"), Some("headset"), None, false);
        assert_eq!(m, s("headset"));
        // default passes through the headset, then moves on
        let m = calls_memory(Some("headset"), Some("headset"), m, true);
        assert_eq!(m, s("headset"));
        assert_eq!(calls_memory(Some("monitor"), Some("headset"), m, true), s("headset"));
    }

    #[test]
    fn unifying_in_windows_forgets_and_unplugging_does_not() {
        assert_eq!(calls_memory(Some("monitor"), Some("monitor"), s("headset"), true), None);
        assert_eq!(calls_memory(Some("monitor"), Some("monitor"), s("headset"), false), s("headset"));
        assert_eq!(calls_memory(Some("a"), Some("b"), s("headset"), true), s("b"));
    }
}
