/** The cards of the notch "Now" tab. */
import { useState, type ReactNode } from "react";
import { backend } from "../backend";
import { currentOutput, OutputPicker, Seek, Transport, TrackRow } from "../shared/audio";
import { bytes, clock, hoursMinutes, taskDate, useHistory, useNow, useSettings, useTopic, type Task, useStore } from "../shared/lib";
import { Empty, FileIcon, Icon, Popover, Slider, Spark, Val } from "../shared/ui";
import { describe, useWeather } from "../shared/weather";

function Head({ icon, title, meta }: { icon: string; title: string; meta?: ReactNode }) {
  return (
    <div className="cardhead">
      <Icon name={icon} /><span className="ell grow">{title}</span>{meta && <span className="meta">{meta}</span>}
    </div>
  );
}

const open = (target: string) => void backend.call("open", { target });
const gb = (n: number) => (n / 2 ** 30).toFixed(1);

function Media() {
  const m = useTopic("media");
  if (!m) {
    return (
      <>
        <Empty icon="note" text="Nothing playing" />
        <div className="center"><Transport m={null} /></div>
      </>
    );
  }
  return (
    <div className="col between fill">
      <TrackRow m={m} />
      <Seek m={m} />
    </div>
  );
}

function Sound() {
  const a = useTopic("audio");
  const [settings] = useSettings();
  const [picker, setPicker] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const dev = currentOutput(a);
  const volume = scrub ?? a?.volume;
  const cycle = () => {
    if (!settings.quickSwitch || !a || a.outputs.length < 2) return;
    const i = a.outputs.findIndex((d) => d.is_default);
    void backend.call("set_output", { id: a.outputs[(i + 1) % a.outputs.length].id });
  };
  return (
    <div className="col between fill">
      <div className="cardhead big" onClick={cycle}>
        <Icon name={dev?.kind ?? "speakers"} /><span className="ell grow">{dev?.name ?? "No output device"}</span>
        <span className="meta"><Val v={volume != null ? Math.round(volume * 100) : null} unit="%" /></span>
      </div>
      <Slider value={a?.volume ?? 0} disabled={a?.volume == null} onScrub={setScrub} onChange={(value) => void backend.call("volume", { value })} />
      <div className="row-h">
        <button className={`toggle-btn ${a?.mic_muted === false ? "on" : ""}`} disabled={a?.mic_muted == null}
          title={a?.mic_muted ? "Microphone muted" : "Microphone on"} onClick={() => void backend.call("mic_mute", { muted: !a!.mic_muted })}>
          <Icon name={a?.mic_muted ? "micoff" : "mic"} size={18} />
        </button>
        <button className={`toggle-btn ${a?.muted === false ? "on" : ""}`} disabled={a?.muted == null}
          title={a?.muted ? "Output muted" : "Output on"} onClick={() => void backend.call("mute", { muted: !a!.muted })}>
          <Icon name={a?.muted ? "mute" : "volume"} size={18} />
        </button>
        <span className="grow" />
        <button className="toggle-btn wide" title="Choose output device" data-popover-toggle onClick={() => setPicker((p) => !p)}>
          <Icon name="outputs" size={18} /><Icon name="chevron" size={14} />
        </button>
      </div>
      {picker && (
        <Popover className="sheet" onClose={() => setPicker(false)}>
          <OutputPicker audio={a} onDone={() => setPicker(false)} />
        </Popover>
      )}
    </div>
  );
}

function Outputs() {
  const a = useTopic("audio");
  return <div className="scroll fill"><OutputPicker audio={a} /></div>;
}

export function deviceIcon(name: string) {
  const n = name.toLowerCase();
  if (n.includes("mouse")) return "mouse";
  if (n.includes("keyboard")) return "keyboard";
  if (n.includes("headset")) return "headset";
  if (n.includes("headphone") || n.includes("buds")) return "headphones";
  if (n.includes("monitor") || n.includes("display")) return "monitor";
  if (n.includes("mic") || n.includes("seiren")) return "mic";
  if (n.includes("bluetooth")) return "bluetooth";
  if (n.includes("speaker")) return "speakers";
  return "device";
}

function Devices() {
  const d = useTopic("devices");
  if (d === undefined) return <><Head icon="headphones" title="Connected devices" /><div className="shimmer" /></>;
  if (d === null) return <><Head icon="headphones" title="Connected devices" /><Empty icon="device" text="Device list unavailable" /></>;
  const shown = d.length > 6 ? d.slice(0, 5) : d;
  return (
    <>
      <Head icon="headphones" title="Connected devices" meta={`${d.length} items`} />
      {d.length === 0 ? <Empty icon="device" text="No connected devices" /> : (
        <div className="devgrid">
          {shown.map((x) => (
            <div key={x.id} className="devrow" title={x.name}>
              <Icon name={deviceIcon(x.name)} /><span className="ell grow">{x.name}</span>
              {x.battery != null && (
                <span className={`batt ${x.battery <= 10 ? "danger" : x.battery <= 20 ? "warn" : ""}`}><Icon name="battery" />{x.battery}%</span>
              )}
            </div>
          ))}
          {d.length > 6 && <div className="devrow t2">+{d.length - 5} more</div>}
        </div>
      )}
    </>
  );
}

function Network({ narrow }: { narrow?: boolean }) {
  const s = useTopic("system");
  const apps = useTopic("netapps");
  const h = useHistory("net");
  const span = !s ? "" : s.net_covered >= 3600 ? "last hour" : "since start";
  const total = apps?.reduce((n, a) => n + a.down + a.up, 0) ?? 0;
  if (!narrow && apps && total > 0) {
    // Windows attributes usage per app over the real last hour
    const shade = ["var(--text-1)", "var(--text-2)", "var(--text-3)"];
    return (
      <>
        <Head icon="net" title="Network usage" meta="Last hour" />
        <div className="usebar">{apps.slice(0, 6).map((a, i) => <i key={a.name} style={{ flex: a.down + a.up, background: shade[Math.min(i, 2)] }} />)}</div>
        {apps.slice(0, 3).map((a, i) => (
          <div key={a.name} className="userow">
            <i style={{ background: shade[i] }} /><span className="ell grow">{a.name}</span>
            <span className="t2">{Math.round(((a.down + a.up) / total) * 100)}%</span><b>{bytes(a.down + a.up)}</b>
          </div>
        ))}
        <div className="t3 cap ell">Now ↓ {s ? bytes(s.net_down) : "—"}/s ↑ {s ? bytes(s.net_up) : "—"}/s</div>
      </>
    );
  }
  return (
    <>
      <Head icon="net" title={narrow ? "Network" : "Network usage"} meta={!narrow && s ? `↓ ${bytes(s.net_hour_down)} ${span}` : undefined} />
      <div className={narrow ? "col" : "row-h figures"}>
        <div className="figure">↓ {s ? bytes(s.net_down) : "—"}<small>/s</small></div>
        <div className="figure">↑ {s ? bytes(s.net_up) : "—"}<small>/s</small></div>
      </div>
      <Spark data={h} max={0} h={narrow ? 22 : 30} />
      <div className="t3 cap ell">{narrow ? s?.net_adapter ?? "No adapter" : apps === null ? "Per-app usage unavailable on this PC" : "No per-app usage recorded yet"}</div>
    </>
  );
}

function WeatherCard() {
  const [settings] = useSettings();
  const w = useWeather(settings);
  if (!settings.city) return <><Head icon="cloud" title="Weather" /><Empty icon="cloud" text="No city set" action="Set your city" onAction={() => void backend.call("settings", { page: "weather" })} /></>;
  if (!w) return <><Head icon="cloud" title={settings.city.name} /><Empty icon="cloud" text="Weather unavailable" /></>;
  const [label, icon] = describe(w.code, w.isDay);
  const age = Math.floor((Date.now() - w.at) / 3600_000);
  return (
    <div className="weather fill">
      <div className="now">
        <div className="row-h"><Icon name={icon} size={22} /><span className="xl">{Math.round(w.temp)}°</span></div>
        <div>{label}</div>
        <div className="t2 cap">{Math.round(w.days[0].lo)}° / {Math.round(w.days[0].hi)}°</div>
        <div className="t3 cap ell">{age >= 1 ? `Updated ${age} h ago` : settings.city.name}</div>
      </div>
      {w.days.slice(1, 7).map((d) => (
        <div key={d.date} className="wday">
          <span className="cap">{new Date(d.date + "T12:00").toLocaleDateString("en", { weekday: "short" })}</span>
          <Icon name={describe(d.code)[1]} />
          <span>{Math.round(d.hi)}°</span><span className="t2">{Math.round(d.lo)}°</span>
        </div>
      ))}
    </div>
  );
}

function Meter({ label, value, spark, lines }: { label: string; value: number | null | undefined; spark: number[]; lines: ReactNode }) {
  return (
    <>
      <Head icon={label === "GPU" ? "gpu" : label === "CPU" ? "chip" : "memory"} title={label} />
      <div className="row-h">
        <span className="xl"><Val v={value != null ? Math.round(value) : null} />{value != null && <small>%</small>}</span>
        <div className="grow"><Spark data={spark} /></div>
      </div>
      <div className="lines">{lines}</div>
    </>
  );
}

function Gpu() {
  const s = useTopic("system");
  const h = useHistory("gpu");
  const vram = s?.vram_used != null && s.vram_total ? Math.round((s.vram_used / s.vram_total) * 100) : null;
  return <Meter label="GPU" value={s?.gpu} spark={h} lines={<>
    <div><span className="t2">VRAM</span> <Val v={vram} unit="%" /></div>
    <div><span className="t2">Temp</span> <Val v={s?.gpu_temp} unit="°" why="Sensor not exposed" /></div>
  </>} />;
}

function Cpu() {
  const s = useTopic("system");
  const h = useHistory("cpu");
  return <Meter label="CPU" value={s?.cpu} spark={h} lines={<>
    <div><span className="t2">Clock</span> <Val v={s?.cpu_ghz?.toFixed(1)} unit=" GHz" /></div>
    <div><span className="t2">Temp</span> <Val v={s?.cpu_temp} unit="°" why="Needs a kernel driver" /></div>
  </>} />;
}

function Memory() {
  const s = useTopic("system");
  const pct = s ? (s.mem_used / s.mem_total) * 100 : null;
  const h = useHistory("mem");
  return <Meter label="Memory" value={pct} spark={h} lines={<div className="t2">{s ? `${gb(s.mem_used)} / ${gb(s.mem_total)} GB` : "—"}</div>} />;
}

export function MeterBar({ label, value, unit = "%", max = 100 }: { label: string; value: number | null | undefined; unit?: string; max?: number }) {
  return (
    <div className="meterbar">
      <div className="row-h between"><span>{label}</span><span><Val v={value != null ? Math.round(value) : null} unit={unit} /></span></div>
      <div className="bar"><i className={value != null && value / max >= 0.85 ? "hot" : ""} style={{ width: `${Math.min(100, ((value ?? 0) / max) * 100)}%` }} /></div>
    </div>
  );
}

function SystemCard() {
  const s = useTopic("system");
  return (
    <>
      <Head icon="chip" title="System" />
      <div className="meters">
        <MeterBar label="CPU" value={s?.cpu} />
        <MeterBar label="GPU" value={s?.gpu} />
        <MeterBar label="Memory" value={s ? (s.mem_used / s.mem_total) * 100 : null} />
        <MeterBar label="GPU temp" value={s?.gpu_temp} unit="°" />
      </div>
    </>
  );
}

function AiTasks() {
  return <><Head icon="terminal" title="AI tasks" /><Empty icon="terminal" text="No task source connected" /></>;
}

export function nextEvent(tasks: Task[], now: Date, graceMs = 0) {
  return tasks
    .filter((t) => !t.done && t.date && t.time)
    .map((t) => ({ t, at: taskDate(t)! }))
    .filter((x) => x.at.getTime() + graceMs >= now.getTime())
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
}

function NextEvent() {
  const [tasks] = useStore<Task[]>("tasks", []);
  const [settings] = useSettings();
  const now = useNow(10_000);
  const n = nextEvent(tasks, now);
  const mins = n ? Math.round((n.at.getTime() - now.getTime()) / 60_000) : 0;
  return (
    <>
      <Head icon="calendar" title="Next event" />
      {!n ? <Empty icon="calendar" text="No upcoming events" /> : (
        <div className="col">
          <div className="title ell">{n.t.title}</div>
          <div className="t2">{n.at.toLocaleDateString("en", { weekday: "short" })} {clock(n.at, settings.hour12)}</div>
          <div className="accent">in {mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.floor(mins / 60)} h ${mins % 60} m` : `${Math.floor(mins / 1440)} d`}</div>
        </div>
      )}
    </>
  );
}

export function Downloads() {
  const d = useTopic("downloads");
  return (
    <>
      <Head icon="download" title="Downloads" />
      {!d?.length ? <Empty icon="download" text="No recent downloads" /> : d.slice(0, 3).map((f) => (
        <button key={f.path} className="dlrow" title="Click to open, right-click for folder"
          onClick={() => !f.partial && open(f.path)} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); void backend.call("reveal", { path: f.path }); }}>
          <FileIcon path={f.partial ? null : f.path} kind={f.partial ? "archive" : undefined} size={18} />
          <span className="grow ell">{f.name}</span><span className="t2 cap">{f.partial && !f.active ? "Paused · " : ""}{bytes(f.size)}</span>
          {f.active && <span className="indet" />}
        </button>
      ))}
    </>
  );
}

function Battery() {
  const s = useTopic("system");
  const b = s?.battery;
  return (
    <>
      <Head icon="battery" title="Battery" />
      {!b ? <Empty icon="battery" text={s ? "No battery" : "Unavailable"} /> : (
        <div className="col">
          <span className={`xl ${b.percent <= 10 ? "danger" : b.percent <= 20 ? "warn" : ""}`}>{b.percent}<small>%</small></span>
          <span className="t2">{b.charging ? "Charging" : b.seconds_left ? `${hoursMinutes(b.seconds_left)} left` : "On battery"}</span>
        </div>
      )}
    </>
  );
}

export const CARDS: Record<string, { label: string; icon: string; wide: boolean; C: () => ReactNode }> = {
  media: { label: "Media", icon: "note", wide: true, C: Media },
  sound: { label: "Sound", icon: "volume", wide: true, C: Sound },
  devices: { label: "Devices", icon: "headphones", wide: true, C: Devices },
  usage: { label: "Network usage", icon: "net", wide: true, C: () => <Network /> },
  weather: { label: "Weather", icon: "cloud", wide: true, C: WeatherCard },
  gpu: { label: "GPU", icon: "gpu", wide: false, C: Gpu },
  cpu: { label: "CPU", icon: "chip", wide: false, C: Cpu },
  system: { label: "System", icon: "chip", wide: true, C: SystemCard },
  ai: { label: "AI tasks", icon: "terminal", wide: true, C: AiTasks },
  event: { label: "Next event", icon: "calendar", wide: false, C: NextEvent },
  downloads: { label: "Downloads", icon: "download", wide: true, C: Downloads },
  battery: { label: "Battery", icon: "battery", wide: false, C: Battery },
  network: { label: "Network", icon: "globe", wide: false, C: () => <Network narrow /> },
  memory: { label: "Memory", icon: "memory", wide: false, C: Memory },
  outputs: { label: "Output devices", icon: "outputs", wide: true, C: Outputs },
  blank: { label: "Blank panel", icon: "image", wide: false, C: () => null },
};

export const DEFAULT_CARDS = ["media", "sound", "devices", "usage", "weather", "gpu", "cpu", "system"];
