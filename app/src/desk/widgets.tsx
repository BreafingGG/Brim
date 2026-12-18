/** Every desktop widget. Each gets its size and its own persisted `data`. */
import { useEffect, useState, type ReactNode } from "react";
import { backend } from "../backend";
import { media, OutputPicker, currentOutput, Seek, Transport, TrackRow } from "../shared/audio";
import { clock, day, mmss, taskDate, uid, useNow, useSettings, useStore, useTopic, type Task } from "../shared/lib";
import { Art, Empty, FileIcon, Icon, Popover, Slider, TextInput } from "../shared/ui";
import { cityMinutes, clockMinutes, describe, searchCity, useWeather } from "../shared/weather";
import type { Size } from "./model";

export interface WidgetProps { size: Size; data: any; setData: (d: any) => void }

const settingsPage = (page: string) => void backend.call("settings", { page });

function Music({ size }: WidgetProps) {
  const m = useTopic("media");
  const audio = useTopic("audio");
  if (size === "S") {
    return (
      <div className="col center fill musicS">
        <Art src={m?.art} size={44} />
        <div className="ell strong wfull">{m?.title ?? "Nothing playing"}</div>
        <Transport m={m} size={14} />
        {m && <div className="wfull"><Seek m={m} times={false} /></div>}
      </div>
    );
  }
  if (size === "bar") {
    return (
      <div className="musicbar">
        <Art src={m?.art} size={118} />
        <Transport m={m} />
        <button className={`iconbtn ${m?.repeat ? "accent" : ""}`} title="Repeat" disabled={m?.repeat == null} onClick={() => media("repeat", (m!.repeat! + 1) % 3)}><Icon name="repeat" /></button>
        <button className={`iconbtn ${m?.shuffle ? "accent" : ""}`} title="Shuffle" disabled={m?.shuffle == null} onClick={() => media("shuffle", m!.shuffle ? 0 : 1)}><Icon name="shuffle" /></button>
        <div className="grow col">
          <div className="ell">{m ? <><b>{m.title}</b> <span className="t2">- {m.artist}</span></> : <span className="t2">Nothing playing</span>}</div>
          {m && <Seek m={m} />}
        </div>
        <Icon name="volume" />
        <Slider className="vol" value={audio?.volume ?? 0} disabled={audio?.volume == null} onChange={(value) => void backend.call("volume", { value })} />
      </div>
    );
  }
  if (!m) return <div className="col center fill"><Art src={null} size={56} /><span className="t2">Nothing playing</span></div>;
  return <div className="col between fill"><TrackRow m={m} art={64} /><Seek m={m} /></div>;
}

function MusicArt() {
  const m = useTopic("media");
  return (
    <div className="artfull">
      <Art src={m?.art} size="100%" radius={0} />
      <div className="shade">
        <div className="ell strong">{m?.title ?? "Nothing playing"}</div>
        <div className="ell t2 cap">{m?.artist}</div>
        {m && <Seek m={m} times={false} />}
      </div>
    </div>
  );
}

function Calendar({ size }: WidgetProps) {
  const now = useNow(60_000);
  const [offset, setOffset] = useState(0);
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  const cells = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  return (
    <div className={`calendar ${size === "S" ? "small" : ""}`}>
      {size !== "S" && (
        <div className="row-h between">
          <b>{first.toLocaleDateString("en", { month: "long" })} <span className="t2">{first.getFullYear()}</span></b>
          <span>
            <button className="iconbtn" title="Previous month" onClick={() => setOffset(offset - 1)}><Icon name="left" /></button>
            <button className="iconbtn" title="Next month" onClick={() => setOffset(offset + 1)}><Icon name="right" /></button>
          </span>
        </div>
      )}
      <div className="calgrid">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <span key={i} className={i % 6 === 0 ? "weekend" : "t2"}>{d}</span>)}
        {cells.map((d) => (
          <span key={d.getTime()} className={`${day(d) === day(now) ? "today" : ""} ${d.getMonth() !== first.getMonth() ? "t3" : d.getDay() % 6 === 0 ? "weekend" : ""}`}>{d.getDate()}</span>
        ))}
      </div>
    </div>
  );
}

// a module-level component: one defined inside Mixer would remount (and drop the drag) on every update
function MixRow({ label, badge, v, muted, set, toggle }: { label: string; badge: string; v: number; muted: boolean; set: (v: number) => void; toggle: () => void }) {
  const [scrub, setScrub] = useState<number | null>(null);
  const shown = scrub ?? (muted ? 0 : v);
  return (
    <div className="mixrow">
      <Slider className="mix" value={muted ? 0 : v} onChange={set} onScrub={setScrub} />
      <button className="badge" title={muted ? "Unmute" : "Mute"} onClick={toggle}>{badge}</button>
      <span className="name ell">{label}</span>
      <span className="pct">{muted && scrub == null ? "Mute" : `${Math.round(shown * 100)}%`}</span>
    </div>
  );
}

function Mixer() {
  const a = useTopic("audio");
  const [picker, setPicker] = useState(false);
  const dev = currentOutput(a);
  if (a && !a.available) return <Empty icon="volume" text="Audio unavailable" />;
  return (
    <div className="col fill mixer">
      <div className="row-h">
        <button className="devbtn grow" data-popover-toggle onClick={() => setPicker(!picker)}><Icon name={dev?.kind ?? "speakers"} /><span className="ell">{dev?.name ?? "No output"}</span><Icon name="chevron" size={14} /></button>
        <button className="iconbtn" title="Bluetooth" onClick={() => void backend.call("open", { target: "ms-settings:bluetooth" })}><Icon name="bluetooth" /></button>
      </div>
      {picker && <Popover className="sheet" onClose={() => setPicker(false)}><OutputPicker audio={a} onDone={() => setPicker(false)} /></Popover>}
      <div className="scroll grow">
        {a?.volume != null && <MixRow label="All" badge="All" v={a.volume} muted={!!a.muted} set={(value) => void backend.call("volume", { value })} toggle={() => void backend.call("mute", { muted: !a.muted })} />}
        {a?.sessions.map((s) => (
          <MixRow key={s.name} label={s.name} badge={s.name.slice(0, 2)} v={s.volume} muted={s.muted}
            set={(value) => void backend.call("app_volume", { pid: s.pid, value })} toggle={() => void backend.call("app_mute", { pid: s.pid, muted: !s.muted })} />
        ))}
        {a && a.sessions.length === 0 && <div className="t2 center">No apps playing audio</div>}
      </div>
    </div>
  );
}

function Digital({ size }: WidgetProps) {
  const [s] = useSettings();
  const now = useNow();
  return (
    <div className="col center fill">
      <div className={`hero ${size === "L" ? "big" : size === "S" ? "small" : ""}`}>{clock(now, s.hour12).replace(/\s?[ap]m/i, "")}<small>{String(now.getSeconds()).padStart(2, "0")}</small></div>
      <div className="t2">{now.toLocaleDateString("en", { month: "long", day: "numeric", weekday: "long" })}</div>
    </div>
  );
}

function Analog() {
  const now = useNow();
  const hand = (deg: number, len: number, width: number, color: string) => (
    <line x1="50" y1="50" x2={50 + Math.sin((deg * Math.PI) / 180) * len} y2={50 - Math.cos((deg * Math.PI) / 180) * len} stroke={color} strokeWidth={width} strokeLinecap="round" />
  );
  const h = (now.getHours() % 12) + now.getMinutes() / 60;
  return (
    <svg viewBox="0 0 100 100" width="100%" height="100%">
      {[0, 90, 180, 270].map((d) => <line key={d} x1="50" y1="6" x2="50" y2="12" stroke="var(--text-2)" strokeWidth="1.6" transform={`rotate(${d} 50 50)`} />)}
      {hand(h * 30, 24, 3.2, "var(--text-1)")}
      {hand(now.getMinutes() * 6, 36, 2.2, "var(--text-1)")}
      {hand(now.getSeconds() * 6, 40, 0.9, "var(--accent)")}
      <circle cx="50" cy="50" r="2.4" fill="var(--text-1)" />
    </svg>
  );
}

interface City { name: string; tz: string }

function offsetMinutes(tz: string, now: Date) {
  const there = new Date(now.toLocaleString("en-US", { timeZone: tz }));
  const here = new Date(now.toLocaleString("en-US"));
  return Math.round((there.getTime() - here.getTime()) / 60_000);
}

function World({ size }: WidgetProps) {
  const [cities, setCities] = useStore<City[]>("cities", []);
  const [s] = useSettings();
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ name: string; detail: string; timezone: string }[]>([]);
  const max = size === "L" ? 6 : 2;
  return (
    <div className="col fill world">
      <div className="row-h between">
        <span className="lg">{clock(now, s.hour12)}</span>
        <button className="iconbtn" title="Add a city" onClick={() => setAdding(!adding)}><Icon name={adding ? "close" : "plus"} /></button>
      </div>
      {adding ? (
        <div className="col scroll grow">
          <TextInput value={q} onChange={setQ} placeholder="City, then Enter" onEnter={() => void searchCity(q).then(setHits).catch(() => setHits([]))} />
          {hits.map((h, i) => (
            <button key={i} className="listrow" onClick={() => { setCities([...cities, { name: h.name, tz: h.timezone }]); setAdding(false); setQ(""); setHits([]); }}>{h.name} <span className="t3 cap">{h.detail}</span></button>
          ))}
        </div>
      ) : cities.length === 0 ? <div className="t2 center grow">Add a city</div> : (
        cities.slice(0, max).map((c, i) => {
          const off = offsetMinutes(c.tz, now);
          const there = new Date(now.getTime() + off * 60_000);
          const isDay = there.getHours() >= 6 && there.getHours() < 18;
          return (
            <div key={i} className="row-h cityrow">
              <span style={{ color: isDay ? "var(--sun)" : "var(--text-3)" }}><Icon name={isDay ? "sun" : "moon"} size={14} /></span>
              <span className="grow ell">{c.name}</span>
              <span className="t2">{off >= 0 ? "+" : "−"}{Math.abs(off / 60)}h</span>
              <b>{clock(there, s.hour12)}</b>
              <button className="iconbtn hoveronly" title="Remove city" onClick={() => setCities(cities.filter((_, j) => j !== i))}><Icon name="close" size={12} /></button>
            </div>
          );
        })
      )}
    </div>
  );
}

export interface TimerState { end: number | null; left: number; total: number }

function Timer() {
  const [t, setT] = useStore<TimerState>("timer", { end: null, left: 0, total: 0 });
  const [s] = useSettings();
  useNow(t.end && t.end > Date.now() ? 250 : 3600_000);
  const left = t.end ? Math.max(0, (t.end - Date.now()) / 1000) : t.left;
  const running = !!t.end && left > 0;
  const add = (sec: number) => setT(running ? { end: t.end! + sec * 1000, left: 0, total: t.total + sec } : { end: null, left: left + sec, total: Math.max(left + sec, 1) });
  return (
    <div className="col center fill timer">
      <div className="t2 cap">Timer</div>
      <div className="xl">{mmss(Math.ceil(left))}</div>
      <div className="bar"><i style={{ width: `${t.total ? (left / t.total) * 100 : 0}%` }} /></div>
      <div className="row-h">
        {!running && left === 0 && <button className="chip" onClick={() => add(60)}>+1</button>}
        <button className="chip" onClick={() => add(300)}>+5</button>
        <button className="iconbtn play" title={running ? "Pause" : "Start"} disabled={left <= 0}
          onClick={() => setT(running ? { ...t, end: null, left } : { ...t, end: Date.now() + left * 1000, left: 0 })}><Icon name={running ? "pause" : "play"} fill /></button>
        <button className="iconbtn" title="Reset" onClick={() => setT({ end: null, left: 0, total: 0 })}><Icon name="reset" /></button>
      </div>
      <div className="t3 cap">{running ? `Ends ${clock(new Date(t.end!), s.hour12)}` : t.end ? "Time's up" : " "}</div>
    </div>
  );
}

function DateWidget() {
  const now = useNow(60_000);
  return (
    <div className="col center fill">
      <div>{now.toLocaleDateString("en", { month: "long" })}</div>
      <div className="daynum">{now.getDate()}</div>
      <div className="t2">{now.toLocaleDateString("en", { weekday: "long" })}</div>
    </div>
  );
}

function Schedule() {
  const [tasks, setTasks] = useStore<Task[]>("tasks", []);
  const [s] = useSettings();
  const now = useNow(30_000);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ title: "", date: "", time: "" });
  const today = day(now);
  const tomorrow = day(shift(now, 1));
  const soon = (t: Task) => {
    if (t.done || !t.date || !t.time) return null;
    const mins = Math.round((taskDate(t)!.getTime() - now.getTime()) / 60_000);
    return mins < 0 || mins >= 1440 ? null : mins < 60 ? `in ${mins} min` : `in ${Math.floor(mins / 60)} h ${mins % 60} m`;
  };
  const groups: [string, (t: Task) => boolean][] = [
    ["Past", (t) => !t.done && !!t.date && (t.date < today || (t.date === today && !!t.time && taskDate(t)! < now))],
    ["Today", (t) => !t.done && t.date === today && (!t.time || taskDate(t)! >= now)],
    ["Tomorrow", (t) => !t.done && t.date === tomorrow],
    ["Later", (t) => !t.done && !!t.date && t.date > tomorrow],
    ["No date", (t) => !t.done && !t.date],
    ["Done", (t) => t.done],
  ];
  const add = () => {
    if (!draft.title.trim()) return;
    setTasks([...tasks, { id: uid(), title: draft.title.trim(), date: draft.date || (draft.time ? today : undefined), time: draft.time || undefined, done: false }]);
    setDraft({ title: "", date: "", time: "" });
    setAdding(false);
  };
  return (
    <div className="col fill">
      <div className="row-h between"><b>Schedule</b><button className="iconbtn" title="Add" onClick={() => setAdding(!adding)}><Icon name={adding ? "close" : "plus"} /></button></div>
      {adding && (
        <div className="col addform">
          <TextInput value={draft.title} onChange={(title) => setDraft({ ...draft, title })} placeholder="What?" onEnter={add} />
          <div className="row-h">
            <TextInput type="date" value={draft.date} onChange={(date) => setDraft({ ...draft, date })} />
            <TextInput type="time" value={draft.time} onChange={(time) => setDraft({ ...draft, time })} />
            <button className="chip on" onClick={add}>Add</button>
          </div>
        </div>
      )}
      <div className="scroll grow">
        {tasks.length === 0 && !adding && <div className="t2 center">Nothing scheduled</div>}
        {groups.map(([label, test]) => {
          const list = tasks.filter(test).sort((a, b) => (taskDate(a)?.getTime() ?? 0) - (taskDate(b)?.getTime() ?? 0));
          if (!list.length && label !== "Today") return null;
          return (
            <div key={label}>
              <div className={`cap ${label === "Past" ? "danger" : "t3"}`}>{label === "Past" ? "Overdue" : label}</div>
              {label === "Today" && <div className="nowline"><span>{clock(now, s.hour12)}</span></div>}
              {list.map((t) => (
                <div key={t.id} className={`task ${t.done ? "done" : ""}`}>
                  <button className="check" title="Done" onClick={() => setTasks(tasks.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))}>{t.done && <Icon name="check" size={12} />}</button>
                  <span className="grow ell">{t.title}</span>
                  {soon(t) && <span className="accent cap">{soon(t)}</span>}
                  <span className="t2 cap">{t.date && t.date !== today ? t.date.slice(5) + " " : ""}{t.time ? clock(taskDate(t)!, s.hour12) : ""}</span>
                  <button className="iconbtn hoveronly" title="Delete" onClick={() => setTasks(tasks.filter((x) => x.id !== t.id))}><Icon name="close" size={12} /></button>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface Habit { id: string; name: string; done: string[]; since?: string }

/** A day counts when every habit that already existed then was done. */
export function allDoneOn(habits: Habit[], d: string) {
  const due = habits.filter((h) => !h.since || h.since <= d);
  return due.length > 0 && due.every((h) => h.done.includes(d));
}
export function streakOf(habits: Habit[], today: Date) {
  // today not finished yet does not break the streak
  let n = 0;
  for (let i = allDoneOn(habits, day(today)) ? 0 : 1; allDoneOn(habits, day(shift(today, -i))); i++) n++;
  return n;
}

const shift = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

function Habits() {
  const [habits, setHabits] = useStore<Habit[]>("habits", []);
  const [back, setBack] = useState(0);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const now = useNow(60_000);
  const shown = day(shift(now, -back));
  const allDone = (d: string) => allDoneOn(habits, d);
  const streak = streakOf(habits, now);
  const toggle = (id: string) => setHabits(habits.map((h) => (h.id === id ? { ...h, done: h.done.includes(shown) ? h.done.filter((d) => d !== shown) : [...h.done, shown] } : h)));
  const add = () => {
    if (name.trim()) setHabits([...habits, { id: uid(), name: name.trim(), done: [], since: day(new Date()) }]);
    setName("");
    setAdding(false);
  };
  return (
    <div className="col fill habits">
      <div className="row-h between">
        <span>
          <button className="iconbtn" title="Earlier" onClick={() => setBack(back + 1)}><Icon name="left" /></button>
          {back === 0 ? "Today" : shown.slice(5)}
          <button className="iconbtn" title="Later" disabled={back === 0} onClick={() => setBack(back - 1)}><Icon name="right" /></button>
        </span>
        <button className="iconbtn" title="Add habit" onClick={() => setAdding(!adding)}><Icon name={adding ? "close" : "plus"} /></button>
      </div>
      {habits.length > 0 && <div className="segments">{habits.map((h) => <i key={h.id} className={h.done.includes(shown) ? "on" : ""} />)}</div>}
      <div className="row-h"><span className="accent"><Icon name="flame" size={22} fill /></span><span className="lg">{streak}</span><span className="t2 cap">days in a row, all done</span></div>
      <div className="week">
        {Array.from({ length: 7 }, (_, i) => shift(now, i - 6)).map((d) => (
          <span key={d.getTime()} className={allDone(day(d)) ? "accent" : "t3"}><Icon name="flame" fill={allDone(day(d))} /><small>{d.toLocaleDateString("en", { weekday: "narrow" })}</small></span>
        ))}
      </div>
      {habits.length > 0 && (
        <button className="chip wfull" onClick={() => setHabits(habits.map((h) => (h.done.includes(shown) ? h : { ...h, done: [...h.done, shown] })))}>
          {allDone(shown) ? "All done" : "All done today"}
        </button>
      )}
      {adding && <TextInput value={name} onChange={setName} placeholder="New habit, then Enter" onEnter={add} />}
      <div className="scroll grow">
        {habits.length === 0 && !adding && <div className="t2 center">Add your first habit</div>}
        {habits.map((h) => (
          <div key={h.id} className={`task ${h.done.includes(shown) ? "done" : ""}`}>
            <button className="check" title="Done" onClick={() => toggle(h.id)}>{h.done.includes(shown) && <Icon name="check" size={12} />}</button>
            <span className="grow ell">{h.name}</span>
            <span className="t2 cap">{h.done.length} days in total</span>
            <button className="iconbtn hoveronly" title="Delete" onClick={() => setHabits(habits.filter((x) => x.id !== h.id))}><Icon name="close" size={12} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Note({ data, setData }: WidgetProps) {
  return (
    <>
      <i className="notetab" />
      <TextInput multiline className="notetext" value={data?.text ?? ""} onChange={(text) => setData({ text })} placeholder="Write something…" />
    </>
  );
}

function Ring({ label, pct }: { label: string; pct: number | null | undefined }) {
  const c = 2 * Math.PI * 29;
  return (
    <div className="ring">
      <svg width="64" height="64" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="29" fill="none" stroke="var(--fill-2)" strokeWidth="5" />
        <circle cx="32" cy="32" r="29" fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - (pct ?? 0) / 100)} transform="rotate(-90 32 32)" />
        <text x="32" y="37" textAnchor="middle" fill="var(--text-1)" fontSize="14">{pct != null ? `${Math.round(pct)}%` : "—"}</text>
      </svg>
      <span className="cap">{label}</span>
    </div>
  );
}

function Rings() {
  const s = useTopic("system");
  return (
    <div className="row-h rings fill">
      <Ring label="CPU" pct={s?.cpu} />
      <Ring label="RAM" pct={s ? (s.mem_used / s.mem_total) * 100 : null} />
      <Ring label="Disk C:" pct={s?.disk_used != null && s.disk_total ? (s.disk_used / s.disk_total) * 100 : null} />
    </div>
  );
}

function WeatherWidget({ size }: WidgetProps) {
  const [s] = useSettings();
  const w = useWeather(s);
  if (!s.city) return <Empty icon="cloud" text="No city" action="Set your city" onAction={() => settingsPage("weather")} />;
  if (!w) return <Empty icon="cloud" text="Weather unavailable" />;
  const [label, icon] = describe(w.code, w.isDay);
  return (
    <div className="row-h fill">
      <div className="col between fill grow">
        <div className="row-h between"><span className="ell">{s.city.name}</span><Icon name={icon} /></div>
        <div className="xl">{Math.round(w.temp)}°</div>
        <div><b>{label}</b><div className="t2 cap">{Math.round(w.days[0].lo)}° / {Math.round(w.days[0].hi)}°</div></div>
      </div>
      {size === "M" && w.days.slice(1, 5).map((d) => (
        <div key={d.date} className="wday">
          <span className="cap">{new Date(d.date + "T12:00").toLocaleDateString("en", { weekday: "short" })}</span>
          <Icon name={describe(d.code)[1]} /><span>{Math.round(d.hi)}°</span><span className="t2">{Math.round(d.lo)}°</span>
        </div>
      ))}
    </div>
  );
}

function Sky() {
  const [s] = useSettings();
  const w = useWeather(s);
  const now = useNow(60_000);
  // the city's own sunrise, sunset and clock; without a city, 6:00 and 18:00 here
  const rise = w ? clockMinutes(w.days[0].sunrise) : 360;
  const set = w ? clockMinutes(w.days[0].sunset) : 1080;
  const m = w ? cityMinutes(w.utcOffset, now.getTime()) : now.getHours() * 60 + now.getMinutes();
  const isDay = m >= rise && m < set;
  const near = Math.min(Math.abs(m - rise), Math.abs(m - set)) < 60;
  const gradient = near ? "linear-gradient(#3b4a8c,#f29e7a 70%,#ffd9a0)" : isDay ? "linear-gradient(#5aa9f0,#dff1ff 75%,#fff)" : "linear-gradient(#060a1f,#1b2557)";
  const p = isDay ? (m - rise) / (set - rise) : ((m - set + 1440) % 1440) / (1440 - (set - rise));
  return (
    <div className="sky" style={{ background: gradient }}>
      <i style={{ left: `${10 + p * 80}%`, top: `${78 - Math.sin(p * Math.PI) * 58}%`, background: isDay ? "var(--sun)" : "#dfe6f5" }} />
    </div>
  );
}

/** Days since a known new moon, modulo the synodic month. */
export function moonPhase(d: Date) {
  const synodic = 29.530588853;
  const age = (((d.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86_400_000) % synodic + synodic) % synodic;
  return age / synodic;
}

function Moon() {
  const now = useNow(3600_000);
  const p = moonPhase(now);
  const names = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
  const name = names[Math.floor(p * 8 + 0.5) % 8];
  // terminator: half disc plus/minus an ellipse
  const rx = Math.abs(Math.cos(p * 2 * Math.PI)) * 40;
  const waxing = p < 0.5;
  const gibbous = p > 0.25 && p < 0.75;
  const lit = `M50 10 A40 40 0 0 ${waxing ? 1 : 0} 50 90 A${rx} 40 0 0 ${gibbous === waxing ? 1 : 0} 50 10`;
  return (
    <div className="col center fill moon" title={name}>
      <svg viewBox="0 0 100 100" width="100" height="100"><circle cx="50" cy="50" r="40" fill="#2a2d36" /><path d={lit} fill="#e9e6da" /></svg>
      <span className="t2 cap">{name}</span>
    </div>
  );
}

function Launch({ data }: WidgetProps) {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (data?.path) void backend.call("path_info", { paths: [data.path] }).then((i) => setMissing(!i[0]?.exists));
  }, [data?.path]);
  if (!data?.path) return <button className="launch" title="Pick in Settings > Widgets" onClick={() => settingsPage("widgets")}><Icon name="plus" size={28} /></button>;
  return (
    <button className={`launch ${missing ? "gone" : ""}`} title={missing ? `${data.name}: not found` : data.name} onClick={() => void backend.call("open", { target: data.path })}>
      <FileIcon path={data.kind === "recycle" ? null : data.path} kind={data.kind} size={36} />
      {missing && <span className="broken">!</span>}
    </button>
  );
}

export const WIDGETS: Record<string, (p: WidgetProps) => ReactNode> = {
  music: Music, art: MusicArt, mixer: Mixer, digital: Digital, analog: Analog, world: World, timer: Timer,
  date: DateWidget, calendar: Calendar, schedule: Schedule, habits: Habits, note: Note, rings: Rings,
  weather: WeatherWidget, sky: Sky, moon: Moon, launch: Launch,
};
