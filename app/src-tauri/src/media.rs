//! Current media session via WinRT GlobalSystemMediaTransportControls.
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::Duration;

use base64::Engine;
use serde::Serialize;
use tauri::AppHandle;
use windows::Media::Control::*;
use windows::Storage::Streams::DataReader;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

use crate::util::publish;

type Manager = GlobalSystemMediaTransportControlsSessionManager;
type Session = GlobalSystemMediaTransportControlsSession;

pub enum Cmd {
    Toggle,
    Next,
    Prev,
    Seek(f64),
    Shuffle(bool),
    Repeat(u8),
}

#[derive(Serialize, Clone)]
pub struct Media {
    pub title: String,
    pub artist: String,
    pub app: String,
    pub playing: bool,
    /// seconds, valid at time `at` (ms since epoch)
    pub position: f64,
    pub duration: f64,
    pub at: u64,
    pub art: Option<String>,
    pub can_seek: bool,
    pub can_next: bool,
    pub can_prev: bool,
    pub shuffle: Option<bool>,
    pub repeat: Option<u8>,
}

fn art_of(props: &GlobalSystemMediaTransportControlsSessionMediaProperties) -> windows::core::Result<String> {
    let stream = props.Thumbnail()?.OpenReadAsync()?.join()?;
    let size = stream.Size()? as u32;
    let mime = stream.ContentType().map(|s| s.to_string()).unwrap_or_else(|_| "image/png".into());
    let reader = DataReader::CreateDataReader(&stream)?;
    reader.LoadAsync(size)?.join()?;
    let mut buf = vec![0u8; size as usize];
    reader.ReadBytes(&mut buf)?;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(buf)))
}

fn pretty_app(id: &str) -> String {
    let lower = id.to_lowercase();
    for (k, v) in [("spotify", "Spotify"), ("chrome", "Chrome"), ("msedge", "Edge"), ("firefox", "Firefox"), ("zunemusic", "Media Player"), ("vlc", "VLC")] {
        if lower.contains(k) {
            return v.to_string();
        }
    }
    id.rsplit(['\\', '!']).next().unwrap_or(id).trim_end_matches(".exe").to_string()
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn read(s: &Session, art_cache: &mut (String, Option<String>)) -> windows::core::Result<Media> {
    let props = s.TryGetMediaPropertiesAsync()?.join()?;
    let info = s.GetPlaybackInfo()?;
    let controls = info.Controls()?;
    let playing = info.PlaybackStatus()? == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;
    let tl = s.GetTimelineProperties()?;
    let secs = |t: i64| t as f64 / 10_000_000.0;
    let start = secs(tl.StartTime()?.Duration);
    let duration = secs(tl.EndTime()?.Duration) - start;
    let mut position = secs(tl.Position()?.Duration) - start;
    if playing && duration > 0.0 {
        // LastUpdatedTime is in 100 ns units since 1601
        let updated_ms = tl.LastUpdatedTime()?.UniversalTime / 10_000 - 11_644_473_600_000;
        if updated_ms > 0 {
            position += (now_ms() as i64 - updated_ms).max(0) as f64 / 1000.0;
        }
        position = position.min(duration);
    }
    let title = props.Title()?.to_string();
    let artist = props.Artist()?.to_string();
    let key = format!("{title}\u{1}{artist}");
    if art_cache.0 != key || art_cache.1.is_none() {
        *art_cache = (key, art_of(&props).ok());
    }
    Ok(Media {
        title,
        artist,
        app: pretty_app(&s.SourceAppUserModelId()?.to_string()),
        playing,
        position,
        duration: duration.max(0.0),
        at: now_ms(),
        art: art_cache.1.clone(),
        can_seek: controls.IsPlaybackPositionEnabled().unwrap_or(false),
        can_next: controls.IsNextEnabled().unwrap_or(false),
        can_prev: controls.IsPreviousEnabled().unwrap_or(false),
        shuffle: info.IsShuffleActive().ok().and_then(|r| r.Value().ok()),
        repeat: info.AutoRepeatMode().ok().and_then(|r| r.Value().ok()).map(|m| m.0 as u8),
    })
}

fn handle(s: &Session, c: Cmd) -> windows::core::Result<()> {
    match c {
        Cmd::Toggle => s.TryTogglePlayPauseAsync()?.join()?,
        Cmd::Next => s.TrySkipNextAsync()?.join()?,
        Cmd::Prev => s.TrySkipPreviousAsync()?.join()?,
        Cmd::Seek(sec) => {
            let start = s.GetTimelineProperties()?.StartTime()?.Duration;
            s.TryChangePlaybackPositionAsync(start + (sec * 10_000_000.0) as i64)?.join()?
        }
        Cmd::Shuffle(on) => s.TryChangeShuffleActiveAsync(on)?.join()?,
        Cmd::Repeat(m) => s.TryChangeAutoRepeatModeAsync(windows::Media::MediaPlaybackAutoRepeatMode(m as i32))?.join()?,
    };
    Ok(())
}

pub fn current() -> Option<Media> {
    let m = Manager::RequestAsync().ok()?.join().ok()?;
    read(&m.GetCurrentSession().ok()?, &mut Default::default()).ok()
}

/// Same track and state, and the position is where the clock says it should be.
fn unchanged(a: &Media, b: &Media) -> bool {
    let expected = a.position + if a.playing { b.at.saturating_sub(a.at) as f64 / 1000.0 } else { 0.0 };
    a.title == b.title
        && a.artist == b.artist
        && a.playing == b.playing
        && a.art == b.art
        && a.duration == b.duration
        && a.shuffle == b.shuffle
        && a.repeat == b.repeat
        && (b.position - expected).abs() < 1.5
}

pub fn run(app: AppHandle, rx: Receiver<Cmd>) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let manager = Manager::RequestAsync().and_then(|op| op.join()).ok();
    let mut art = (String::new(), None);
    let mut last: Option<Media> = None;
    loop {
        let session = manager.as_ref().and_then(|m| m.GetCurrentSession().ok());
        let mut now = session.as_ref().and_then(|s| read(s, &mut art).ok());
        // Only re-publish on real changes; the page advances the clock itself.
        if let (Some(a), Some(b)) = (&last, &now) {
            if unchanged(a, b) {
                now = Some(a.clone());
            }
        }
        last = now.clone();
        publish(&app, "media", &now);
        let wait = if crate::game_active() { 4000 } else { 1000 };
        match rx.recv_timeout(Duration::from_millis(wait)) {
            Ok(c) => {
                if let Some(s) = &session {
                    if let Err(e) = handle(s, c) {
                        eprintln!("[media] {e}");
                    }
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}
