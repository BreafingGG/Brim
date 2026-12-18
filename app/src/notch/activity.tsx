/** Which single thing the collapsed pill shows. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { backend, type Download } from "../backend";
import type { TimerState } from "../desk/widgets";
import { currentOutput } from "../shared/audio";
import { clock, useNow, useSettings, useStore, useTopic, type Task } from "../shared/lib";
import { Art, Icon } from "../shared/ui";
import { describe, useWeather } from "../shared/weather";
import { deviceIcon, nextEvent } from "./cards";

/** A download is done when a partial file disappears and a finished file at least as new appears. */
export function finishedDownloads(before: Download[], now: Download[]): Download[] {
  const gone = before.filter((p) => p.partial && !now.some((d) => d.partial && d.path === p.path));
  if (!gone.length) return [];
  const since = Math.min(...gone.map((p) => p.modified)) - 2;
  return now.filter((d) => !d.partial && d.modified >= since && !before.some((b) => b.path === d.path)).slice(0, gone.length);
}

export interface Activity { id: string; body: ReactNode; tall?: boolean; onClick?: () => void; progress?: boolean }

interface Flash extends Activity { until: number; rank: number }

const LOW = 15;

export function useActivity(): Activity {
  const [settings] = useSettings();
  const audio = useTopic("audio");
  const media = useTopic("media");
  const system = useTopic("system");
  const devices = useTopic("devices");
  const downloads = useTopic("downloads");
  const [stash] = useStore<string[]>("stash", []);
  const [tasks] = useStore<Task[]>("tasks", []);
  const [setup] = useStore<{ at: number } | null>("setup", null);
  useEffect(() => {
    if (setup && Date.now() - setup.at < 8000) flash("ready", 2.1, 4000, <><span className="ok"><Icon name="check" size={20} /></span><span className="strong">Brim is ready</span></>);
  }, [setup?.at]);
  const weather = useWeather(settings);
  const now = useNow(1000);
  const [flashes, setFlashes] = useState<Flash[]>([]);
  const flash = (id: string, rank: number, ms: number, body: ReactNode, extra?: Partial<Activity>) =>
    setFlashes((f) => [...f.filter((x) => x.id !== id && x.until > Date.now()), { id, rank, body, until: Date.now() + ms, ...extra }]);

  // volume changes and output switches
  const prev = useRef<{ vol?: number | null; muted?: boolean | null; out?: string }>({});
  useEffect(() => {
    if (!audio) return;
    const out = currentOutput(audio);
    const p = prev.current;
    if (p.out !== undefined && out && p.out !== out.id) {
      flash("output", 4, 2500, <><Icon name={out.kind} size={20} /><span className="ell strong">{out.name}</span><span className="t2">Now playing here</span></>);
    } else if (p.vol !== undefined && (p.vol !== audio.volume || p.muted !== audio.muted)) {
      const v = Math.round((audio.volume ?? 0) * 100);
      flash("volume", 6, 1500, <><Icon name={audio.muted || v === 0 ? "mute" : "volume"} size={20} /><span className="pillbar"><i style={{ width: `${audio.muted ? 0 : v}%` }} /></span><span>{v}%</span></>);
    }
    prev.current = { vol: audio.volume, muted: audio.muted, out: out?.id };
  }, [audio]);

  // devices coming and going
  const known = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!devices) return;
    const map = new Map(devices.map((d) => [d.id, d.name]));
    const before = known.current;
    known.current = map;
    if (!before) return;
    const say = (name: string, what: string) => flash("device", 5, 3000, <><Icon name={deviceIcon(name)} size={20} /><span className="ell strong">{name}</span><span className="t2">{what}</span></>);
    for (const [id, name] of map) if (!before.has(id)) say(name, "Connected");
    for (const [id, name] of before) if (!map.has(id)) say(name, "Disconnected");
  }, [devices]);

  // low battery: once per device until it recovers; only real readings
  const warned = useRef(new Set<string>());
  useEffect(() => {
    const readings: [string, string, number, boolean][] = (devices ?? []).filter((d) => d.battery != null).map((d) => [d.id, d.name, d.battery!, false]);
    if (system?.battery) readings.push(["system", "This PC", system.battery.percent, system.battery.charging]);
    for (const [id, name, pct, charging] of readings) {
      if (pct > LOW || charging) warned.current.delete(id);
      else if (!warned.current.has(id)) {
        warned.current.add(id);
        flash("battery", 2.5, 8000, <><span className="danger"><Icon name="battery" size={20} /></span><span className="ell strong">{name}</span><span className="danger">{pct}% battery</span></>);
      }
    }
  }, [devices, system?.battery?.percent, system?.battery?.charging]);

  const previous = useRef<Download[] | null>(null);
  useEffect(() => {
    if (!downloads) return;
    const before = previous.current;
    previous.current = downloads;
    if (!before) return;
    for (const d of finishedDownloads(before, downloads)) {
      flash("done", 2, 4000, (
        <><span className="ok"><Icon name="check" size={20} /></span><span className="col"><span className="ell strong">{d.name}</span><span className="t2">Downloaded</span></span></>
      ), { tall: true, onClick: () => void backend.call("reveal", { path: d.path }) });
    }
  }, [downloads]);

  // B13: the timer says so when it ends
  const [timer] = useStore<TimerState>("timer", { end: null, left: 0, total: 0 });
  const rung = useRef(0);
  useEffect(() => {
    const t = Date.now();
    if (!timer.end || t < timer.end || t - timer.end > 60_000 || rung.current === timer.end) return;
    rung.current = timer.end;
    flash("timer", 2.2, 10_000, <><span className="accent"><Icon name="clock" size={20} /></span><span className="ell strong">Time's up</span></>);
  }, [now, timer.end]);

  const on = (id: string) => !settings.off.includes(id);
  const list: (Activity & { rank: number })[] = flashes.filter((f) => f.until > Date.now() && on(f.id === "done" ? "download" : f.id));

  const active = downloads?.find((d) => d.active);
  if (active && on("download")) {
    list.push({ id: "download", rank: 1, progress: true, body: <><Icon name="download" size={20} /><span className="ell strong">{active.name}</span><span className="t2">{(active.size / 1e6).toFixed(1)} MB</span></> });
  }
  const soon = nextEvent(tasks, now, 5 * 60_000);
  if (soon && on("meeting") && soon.at.getTime() - now.getTime() <= 10 * 60_000) {
    const mins = Math.ceil((soon.at.getTime() - now.getTime()) / 60_000);
    list.push({ id: "meeting", rank: 3, body: <><Icon name="calendar" size={20} /><span className="ell strong">{soon.t.title}</span><span className="t2">{mins > 0 ? `in ${mins} min` : "now"}</span></> });
  }
  const pausedAt = useRef(0);
  if (!media || media.playing) pausedAt.current = 0;
  else if (!pausedAt.current) pausedAt.current = Date.now();
  if (media && on("music") && (media.playing || Date.now() - pausedAt.current < 30_000)) {
    list.push({ id: "music", rank: 7, body: <><Art src={media.art} size={22} radius={6} /><span className="ell strong grow">{media.title}</span><span className={`eq ${media.playing ? "" : "flat"}`}><i /><i /><i /><i /></span></> });
  }
  if (stash.length && on("stash")) {
    list.push({ id: "stash", rank: 8, body: <><Icon name="tray" size={20} /><span className="strong">{stash.length} {stash.length === 1 ? "item" : "items"}</span><span className="t2">Stashed</span></> });
  }

  const top = list.sort((a, b) => a.rank - b.rank)[0];
  if (top) return top;
  return {
    id: "idle",
    body: <>
      {weather && <><Icon name={describe(weather.code)[1]} size={20} /><span className="strong">{Math.round(weather.temp)}°</span></>}
      <span className="grow" />
      <span className="strong">{clock(now, settings.hour12)}</span>
    </>,
  };
}
