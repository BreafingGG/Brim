//! CPU / memory / disk / network (sysinfo), GPU (PDH + DXGI + NVML), battery,
//! and connected devices. A value that cannot be read is `None`.
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use sysinfo::{CpuRefreshKind, Disks, MemoryRefreshKind, Networks, ProcessRefreshKind, ProcessesToUpdate, System};
use tauri::AppHandle;
use windows::core::{s, w, Interface, HSTRING, PCWSTR};
use windows::Devices::Enumeration::{DeviceInformation, DeviceInformationKind};
use windows::Foundation::IPropertyValue;
use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::System::Performance::*;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

use crate::util::publish;

#[derive(Serialize, Clone)]
pub struct Battery {
    pub percent: u8,
    pub charging: bool,
    pub seconds_left: Option<u32>,
}

#[derive(Serialize, Clone)]
pub struct Stats {
    pub cpu: f32,
    pub cpu_ghz: Option<f64>,
    pub cpu_temp: Option<f32>,
    pub mem_used: u64,
    pub mem_total: u64,
    pub gpu: Option<f64>,
    pub vram_used: Option<f64>,
    pub vram_total: Option<u64>,
    pub gpu_temp: Option<u32>,
    pub disk_used: Option<u64>,
    pub disk_total: Option<u64>,
    pub net_down: f64,
    pub net_up: f64,
    pub net_hour_down: u64,
    pub net_hour_up: u64,
    /// how many seconds of the last hour the totals cover
    pub net_covered: u64,
    pub net_adapter: Option<String>,
    pub battery: Option<Battery>,
}

pub fn battery() -> Option<Battery> {
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut s).ok()? };
    // flag 128 = no system battery, percent 255 = unknown
    if s.BatteryFlag & 128 != 0 || s.BatteryLifePercent > 100 {
        return None;
    }
    Some(Battery {
        percent: s.BatteryLifePercent,
        charging: s.ACLineStatus == 1,
        seconds_left: (s.BatteryLifeTime != u32::MAX).then_some(s.BatteryLifeTime),
    })
}

struct Gpu {
    query: PDH_HQUERY,
    engines: PDH_HCOUNTER,
    memory: PDH_HCOUNTER,
    perf: PDH_HCOUNTER,
}

impl Gpu {
    fn open() -> Option<Gpu> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(None, 0, &mut query) != 0 {
                return None;
            }
            let add = |path: PCWSTR| {
                let mut c = PDH_HCOUNTER::default();
                (PdhAddEnglishCounterW(query, path, 0, &mut c) == 0).then_some(c)
            };
            let g = Gpu {
                query,
                engines: add(w!("\\GPU Engine(*)\\Utilization Percentage")).unwrap_or_default(),
                memory: add(w!("\\GPU Adapter Memory(*)\\Dedicated Usage")).unwrap_or_default(),
                perf: add(w!("\\Processor Information(_Total)\\% Processor Performance")).unwrap_or_default(),
            };
            PdhCollectQueryData(query);
            Some(g)
        }
    }

    unsafe fn array(counter: PDH_HCOUNTER) -> Vec<(String, f64)> {
        let (mut size, mut count) = (0u32, 0u32);
        PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut size, &mut count, None);
        if size == 0 {
            return Vec::new();
        }
        // u64 storage keeps the items aligned
        let mut buf = vec![0u64; size as usize / 8 + 1];
        let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
        if PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut size, &mut count, Some(items)) != 0 {
            return Vec::new();
        }
        std::slice::from_raw_parts(items, count as usize)
            .iter()
            .filter(|i| i.FmtValue.CStatus == 0 || i.FmtValue.CStatus == 1)
            .map(|i| (i.szName.to_string().unwrap_or_default(), i.FmtValue.Anonymous.doubleValue))
            .collect()
    }

    /// (gpu %, dedicated bytes, cpu performance %)
    fn sample(&self) -> (Option<f64>, Option<f64>, Option<f64>) {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return (None, None, None);
            }
            // Like Task Manager: add processes per engine, show the busiest engine.
            let mut per: HashMap<String, f64> = HashMap::new();
            for (name, v) in Self::array(self.engines) {
                if let Some(at) = name.find("_luid_") {
                    *per.entry(name[at..].to_string()).or_default() += v;
                }
            }
            let gpu = (!per.is_empty()).then(|| per.values().fold(0.0_f64, |a, b| a.max(*b)).min(100.0));
            let mem = Self::array(self.memory);
            let vram = (!mem.is_empty()).then(|| mem.iter().map(|m| m.1).fold(0.0_f64, f64::max));
            let mut value = PDH_FMT_COUNTERVALUE::default();
            let perf = (PdhGetFormattedCounterValue(self.perf, PDH_FMT_DOUBLE, None, &mut value) == 0)
                .then(|| value.Anonymous.doubleValue);
            (gpu, vram, perf)
        }
    }
}

fn vram_total() -> Option<u64> {
    unsafe {
        let f: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
        let mut best = 0u64;
        let mut i = 0;
        while let Ok(a) = f.EnumAdapters1(i) {
            i += 1;
            let Ok(d) = a.GetDesc1() else { continue };
            if d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0 {
                best = best.max(d.DedicatedVideoMemory as u64);
            }
        }
        (best > 0).then_some(best)
    }
}

/// NVIDIA temperature through the driver's NVML, when present.
struct Nvml {
    device: *mut core::ffi::c_void,
    temperature: unsafe extern "C" fn(*mut core::ffi::c_void, i32, *mut u32) -> i32,
}

type NvmlHandle = *mut core::ffi::c_void;

impl Nvml {
    fn open() -> Option<Nvml> {
        unsafe {
            let lib = LoadLibraryW(w!("nvml.dll")).ok()?;
            let init = std::mem::transmute::<_, unsafe extern "C" fn() -> i32>(GetProcAddress(lib, s!("nvmlInit_v2"))?);
            let get = std::mem::transmute::<_, unsafe extern "C" fn(u32, *mut NvmlHandle) -> i32>(
                GetProcAddress(lib, s!("nvmlDeviceGetHandleByIndex_v2"))?,
            );
            let temperature = std::mem::transmute::<_, unsafe extern "C" fn(NvmlHandle, i32, *mut u32) -> i32>(
                GetProcAddress(lib, s!("nvmlDeviceGetTemperature"))?,
            );
            if init() != 0 {
                return None;
            }
            let mut device = std::ptr::null_mut();
            (get(0, &mut device) == 0).then_some(Nvml { device, temperature })
        }
    }

    fn read(&self) -> Option<u32> {
        let mut t = 0;
        unsafe { ((self.temperature)(self.device, 0, &mut t) == 0).then_some(t) }
    }
}

pub fn run(app: AppHandle) {
    let mut sys = System::new().expect("system information");
    let mut nets = Networks::new_with_refreshed_list().expect("network list");
    let mut disks = Disks::new_with_refreshed_list().expect("disk list");
    let gpu = Gpu::open();
    let nvml = Nvml::open();
    let vram_total = vram_total();
    sys.refresh_cpu_specifics(CpuRefreshKind::everything());
    let mut hour: VecDeque<(Instant, u64, u64)> = VecDeque::new();
    let mut last = Instant::now();
    let started = Instant::now();
    let mut tick = 0u32;
    loop {
        // game mode: sample rarely while a full-screen app is up
        std::thread::sleep(Duration::from_millis(if crate::game_active() { 10_000 } else { 2000 }));
        tick += 1;
        sys.refresh_cpu_specifics(CpuRefreshKind::everything());
        sys.refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
        nets.refresh(true);
        if tick % 15 == 0 {
            disks.refresh(true);
        }
        let dt = last.elapsed().as_secs_f64().max(0.001);
        last = Instant::now();
        let (mut down, mut up) = (0u64, 0u64);
        let mut busiest: (u64, Option<String>) = (0, None);
        for (name, n) in &nets {
            // virtual adapters would count the same bytes twice
            let name = name.to_string_lossy();
            let l = name.to_lowercase();
            if l.contains("loopback") || l.contains("vethernet") || l.contains("virtual") || l.contains("tailscale") {
                continue;
            }
            down += n.received();
            up += n.transmitted();
            let total = n.total_received() + n.total_transmitted();
            if total > busiest.0 {
                busiest = (total, Some(name.to_string()));
            }
        }
        hour.push_back((Instant::now(), down, up));
        while hour.front().is_some_and(|e| e.0.elapsed() > Duration::from_secs(3600)) {
            hour.pop_front();
        }
        let (gpu_pct, vram, perf) = gpu.as_ref().map(|g| g.sample()).unwrap_or((None, None, None));
        let base_mhz = sys.cpus().first().map(|c| c.frequency()).filter(|f| *f > 0);
        let disk = disks
            .iter()
            .find(|d| d.mount_point().to_string_lossy().eq_ignore_ascii_case("C:\\"));
        let stats = Stats {
            cpu: (sys.global_cpu_usage() * 10.0).round() / 10.0,
            cpu_ghz: base_mhz.zip(perf).map(|(b, p)| (b as f64 * p / 100.0 / 10.0).round() / 100.0),
            cpu_temp: None,
            mem_used: sys.used_memory(),
            mem_total: sys.total_memory(),
            gpu: gpu_pct.map(f64::round),
            vram_used: vram,
            vram_total,
            gpu_temp: nvml.as_ref().and_then(Nvml::read),
            disk_used: disk.map(|d| d.total_space() - d.available_space()),
            disk_total: disk.map(|d| d.total_space()),
            net_down: down as f64 / dt,
            net_up: up as f64 / dt,
            net_hour_down: hour.iter().map(|e| e.1).sum(),
            net_hour_up: hour.iter().map(|e| e.2).sum(),
            net_covered: started.elapsed().as_secs().min(3600),
            net_adapter: busiest.1,
            battery: battery(),
        };
        publish(&app, "system", &stats);
    }
}

#[derive(Serialize)]
pub struct Proc {
    pub name: String,
    pub cpu: f32,
    pub mem: u64,
}

static PROCS: Mutex<Option<System>> = Mutex::new(None);

/// Top processes by CPU then memory, grouped by name. Only read on demand.
pub fn top_processes() -> Vec<Proc> {
    let mut guard = PROCS.lock().unwrap();
    let sys = guard.get_or_insert_with(|| System::new().expect("system information"));
    sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_cpu().with_memory());
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1) as f32;
    let mut by: HashMap<String, (f32, u64)> = HashMap::new();
    for p in sys.processes().values() {
        if p.pid().as_u32() == 0 {
            continue;
        }
        let e = by.entry(p.name().to_string_lossy().trim_end_matches(".exe").to_string()).or_default();
        e.0 += p.cpu_usage() / cores;
        e.1 += p.memory();
    }
    let mut v: Vec<Proc> = by.into_iter().map(|(name, (cpu, mem))| Proc { name, cpu, mem }).collect();
    v.sort_by(|a, b| b.cpu.total_cmp(&a.cpu).then(b.mem.cmp(&a.mem)));
    v.truncate(5);
    v
}

/// Screens, hubs and placeholder entries are not peripherals worth listing.
fn is_peripheral(name: &str) -> bool {
    let n = name.trim().to_lowercase();
    !(n == "idle" || n.contains("monitor") || n.split_whitespace().any(|w| w == "hub"))
}

#[derive(Serialize, Clone)]
pub struct Connected {
    pub id: String,
    pub name: String,
    pub category: String,
    pub battery: Option<u8>,
}

/// Devices as Windows Settings groups them (one "container" per physical device).
pub fn connected_devices() -> windows::core::Result<Vec<Connected>> {
    let props: windows_collections::IIterable<HSTRING> = vec![
        HSTRING::from("System.Devices.Connected"),
        HSTRING::from("System.Devices.Category"),
        HSTRING::from("System.Devices.BatteryLife"),
    ]
    .into();
    let list = DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(
        &HSTRING::new(),
        &props,
        DeviceInformationKind::DeviceContainer,
    )?
    .join()?;
    let mut out = Vec::new();
    for d in list {
        let p = d.Properties()?;
        let get = |k: &str| p.Lookup(&HSTRING::from(k)).ok().and_then(|v| v.cast::<IPropertyValue>().ok());
        if !get("System.Devices.Connected").and_then(|v| v.GetBoolean().ok()).unwrap_or(false) {
            continue;
        }
        let mut cats = windows::core::Array::<HSTRING>::new();
        if let Some(v) = get("System.Devices.Category") {
            let _ = v.GetStringArray(&mut cats);
        }
        let category = cats.first().map(|c| c.to_string()).unwrap_or_default();
        // the computer itself is also a container
        let name = d.Name()?.to_string();
        let id = d.Id()?.to_string();
        // the PC itself and software printers are containers too
        if category.starts_with("Computer")
            || id.eq_ignore_ascii_case("{00000000-0000-0000-FFFF-FFFFFFFFFFFF}")
            || ["Print to PDF", "OneNote", "XPS", "Fax"].iter().any(|v| name.contains(v))
            || !is_peripheral(&name)
        {
            continue;
        }
        out.push(Connected {
            id,
            name,
            category,
            battery: get("System.Devices.BatteryLife").and_then(|v| v.GetUInt8().ok()).filter(|b| *b <= 100),
        });
    }
    out.sort_by(|a, b| b.battery.is_some().cmp(&a.battery.is_some()).then(a.name.cmp(&b.name)));
    Ok(out)
}
