import { useEffect, useState, type ReactNode } from "react";
import { backend, type PathInfo } from "../backend";
import { addPaths } from "../desk/Desk";
import { CATALOG, EMPTY_DESK, placeWidget, gridSize, groupByType, SIZES, widgetRect, type DeskData, type Widget } from "../desk/model";
import { WIDGETS } from "../desk/widgets";
import { CARDS, DEFAULT_CARDS } from "../notch/cards";
import { currentOutput } from "../shared/audio";
import { uid, useSettings, useStore, useTopic, type Profile, type Theme } from "../shared/lib";
import { addToScreen, screenKey, screenOf, showOn, type ScreenCfg, type Screens } from "../shared/screens";
import { FileIcon, Icon, Segmented, TextInput, Toggle } from "../shared/ui";
import { searchCity } from "../shared/weather";
import { DEFAULT_PINS } from "../taskbar/Dock";
import { BAR_DEFAULT, monKey, useMonitors, type BarCfg, type BarStore, type DockMode } from "../taskbar/sync";

const PAGES = [["general", "General"], ["screens", "Screens"], ["sound", "Sound"], ["notch", "Notch"], ["cards", "Now cards"], ["widgets", "Widgets"], ["icons", "Desktop icons"], ["taskbar", "Taskbar"], ["appearance", "Appearance"], ["weather", "Weather"], ["about", "About"]] as const;

function Row({ label, hint, children }: { label: string; hint?: string; children?: ReactNode }) {
  return <div className="srow"><div className="grow"><div>{label}</div>{hint && <div className="t2 cap">{hint}</div>}</div>{children}</div>;
}

function General() {
  const [s, set] = useSettings();
  return (
    <>
      <Row label="Game mode" hint="Hide the notch, widgets and dock over full-screen apps and poll less"><Toggle on={s.gameMode} onChange={(gameMode) => set({ gameMode })} /></Row>
      <Row label="Run setup again" hint="Theme, screens, widgets and cards. Nothing changes until Finish."><button className="chip" onClick={() => void backend.call("wizard", {})}>Run setup</button></Row>
      <Row label="12-hour clock"><Toggle on={s.hour12} onChange={(hour12) => set({ hour12 })} /></Row>
      <Row label="Start with Windows" hint="Opens Brim when you sign in. If you disable it in Task Manager, it stays disabled."><Toggle on={s.startWithWindows} onChange={(startWithWindows) => set({ startWithWindows })} /></Row>
      <Row label="Quit Brim" hint="Also available from the tray icon"><button className="chip" onClick={() => void backend.call("quit", {})}>Quit</button></Row>
    </>
  );
}

function Sound() {
  const [s, set] = useSettings();
  const audio = useTopic("audio");
  const hotkey = useTopic("hotkey");
  const [profiles, setProfiles] = useStore<Profile[]>("profiles", []);
  const [name, setName] = useState("");
  const current = currentOutput(audio);
  const pair = (i: number, v: string) => set({ hotkeyPair: s.hotkeyPair.map((x, j) => (j === i ? v : x)) });
  return (
    <>
      <h3>Switch output with a hotkey</h3>
      <Row label="Shortcut: Ctrl + Alt + key" hint={hotkey?.registered === false ? "Another app already uses this shortcut" : "Toggles the two devices below, or cycles all"}>
        <select value={s.hotkey} onChange={(e) => set({ hotkey: e.target.value })}>
          <option value="">Off</option>
          {"OPSHKJ0123456789".split("").map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </Row>
      {[0, 1].map((i) => (
        <Row key={i} label={i ? "Second device" : "First device"}>
          <select value={s.hotkeyPair[i] ?? ""} onChange={(e) => pair(i, e.target.value)}>
            <option value="">Any</option>
            {audio?.outputs.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.detail})</option>)}
          </select>
        </Row>
      ))}
      <Row label="Click the device name to switch" hint="Cycles outputs from the Sound card header"><Toggle on={s.quickSwitch} onChange={(quickSwitch) => set({ quickSwitch })} /></Row>
      <h3>Sound profiles</h3>
      <Row label="Save the current setup" hint={current ? `${current.name} · ${Math.round((audio?.volume ?? 0) * 100)}% · mic ${audio?.mic_muted ? "muted" : "on"}` : "No output device"}>
        <TextInput value={name} onChange={setName} placeholder="Profile name" />
        <button className="chip on" disabled={!current || !name.trim() || audio?.volume == null} onClick={() => {
          setProfiles([...profiles, { id: uid(), name: name.trim(), output: current!.id, volume: audio!.volume!, micMuted: !!audio!.mic_muted }]);
          setName("");
        }}>Save</button>
      </Row>
      {profiles.map((p) => (
        <Row key={p.id} label={p.name} hint={`${audio?.outputs.find((d) => d.id === p.output)?.name ?? "Device not connected"} · ${Math.round(p.volume * 100)}% · mic ${p.micMuted ? "muted" : "on"}`}>
          <button className="chip" onClick={() => setProfiles(profiles.filter((x) => x.id !== p.id))}>Delete</button>
        </Row>
      ))}
    </>
  );
}

const ACTIVITIES = [["download", "Downloads"], ["meeting", "Meeting soon"], ["output", "Output switched"], ["device", "Device connected"], ["battery", "Low battery"], ["volume", "Volume"], ["music", "Music"], ["stash", "Stashed items"]];

function NotchPage() {
  const [s, set] = useSettings();
  return (
    <>
      <Row label="Open on hover"><Toggle on={s.openOnHover} onChange={(openOnHover) => set({ openOnHover })} /></Row>
      <Row label="Hide when idle" hint="Shrinks to a thin sliver"><Toggle on={s.hideWhenIdle} onChange={(hideWhenIdle) => set({ hideWhenIdle })} /></Row>
      <h3>Live activities</h3>
      {ACTIVITIES.map(([id, label]) => (
        <Row key={id} label={label}><Toggle on={!s.off.includes(id)} onChange={(on) => set({ off: on ? s.off.filter((x) => x !== id) : [...s.off, id] })} /></Row>
      ))}
    </>
  );
}

function Cards() {
  const [cards, setCards] = useStore<string[]>("cards", DEFAULT_CARDS);
  const move = (i: number, by: number) => {
    const next = [...cards];
    const [c] = next.splice(i, 1);
    next.splice(i + by, 0, c);
    setCards(next);
  };
  return (
    <>
      <p className="t2">The cards of the Now tab, in order. You can also drag them in the notch (the + button).</p>
      {cards.filter((c) => CARDS[c]).map((c, i) => (
        <Row key={c} label={CARDS[c].label}>
          <button className="chip" disabled={i === 0} onClick={() => move(i, -1)}>Up</button>
          <button className="chip" disabled={i === cards.length - 1} onClick={() => move(i, 1)}>Down</button>
          <button className="chip" onClick={() => setCards(cards.filter((x) => x !== c))}>Remove</button>
        </Row>
      ))}
      <h3>Add</h3>
      <div className="chips">{Object.keys(CARDS).filter((c) => !cards.includes(c)).map((c) => <button key={c} className="chip" onClick={() => setCards([...cards, c])}>+ {CARDS[c].label}</button>)}</div>
    </>
  );
}

export function MonitorMap({ sel, onSel }: { sel: number; onSel: (i: number) => void }) {
  const mons = useMonitors();
  if (!mons.length) return null;
  const minX = Math.min(...mons.map((m) => m.x));
  const minY = Math.min(...mons.map((m) => m.y));
  const k = 360 / Math.max(1, Math.max(...mons.map((m) => m.x + m.w)) - minX);
  const h = (Math.max(...mons.map((m) => m.y + m.h)) - minY) * k;
  return (
    <div className="monmap" style={{ height: h }}>
      {mons.map((m) => (
        <button key={m.index} className={m.index === sel ? "on" : ""} style={{ left: (m.x - minX) * k, top: (m.y - minY) * k, width: m.w * k - 4, height: m.h * k - 4 }} onClick={() => onSel(m.index)}>{m.index + 1}</button>
      ))}
    </div>
  );
}

function Widgets() {
  const mons = useMonitors();
  const [sel, setSel] = useState(0);
  const [cat, setCat] = useState("All");
  const [desk, setDesk] = useStore<DeskData>(`desk${sel}`, EMPTY_DESK);
  const [full, setFull] = useState(false);
  const mon = mons[sel];
  const add = (type: string) => {
    if (!mon) return;
    const { cols, rows } = gridSize(mon.work_w / mon.scale, mon.work_h / mon.scale);
    const w: Widget = { id: uid(), type, size: CATALOG[type].sizes[0], x: 0, y: 0 };
    const placed = placeWidget(desk, w, cols, rows);
    setFull(!placed);
    if (placed) {
      setDesk({ ...desk, widgets: [...desk.widgets, placed] });
      void showOn(mon, "widgets");
    }
  };
  const launchers = desk.widgets.filter((w) => w.type === "launch");
  const [items, setItems] = useState<PathInfo[]>([]);
  useEffect(() => void backend.call("desktop_items", {}).then(setItems), []);
  return (
    <>
      <MonitorMap sel={sel} onSel={setSel} />
      <p className="t2">{desk.widgets.length} widgets on monitor {sel + 1}. Click a preview to add it. Right-click a widget on the desktop to edit or remove it.</p>
      {full && <div className="banner">No free space on this monitor for that widget.</div>}
      {launchers.map((w) => (
        <Row key={w.id} label="Quick-launch tile" hint={w.data?.path ?? "Not set"}>
          <select value={w.data?.path ?? ""} onChange={(e) => {
            const i = items.find((x) => x.path === e.target.value);
            setDesk({ ...desk, widgets: desk.widgets.map((x) => (x.id === w.id ? { ...x, data: i } : x)) });
          }}>
            <option value="">Choose from Desktop…</option>
            {items.map((i) => <option key={i.path} value={i.path}>{i.name}</option>)}
          </select>
        </Row>
      ))}
      <div className="chips">{["All", "Time", "Media", "System", "Productivity", "Sky", "Launch"].map((c) => <button key={c} className={`chip ${c === cat ? "on" : ""}`} onClick={() => setCat(c)}>{c}</button>)}</div>
      <div className="gallery">
        {Object.entries(CATALOG).filter(([, v]) => cat === "All" || v.category === cat).map(([type, v]) => {
          const size = v.sizes[0];
          const r = widgetRect({ x: 0, y: 0, size });
          const k = Math.min(0.6, 200 / r.width);
          const C = WIDGETS[type];
          const placed = desk.widgets.filter((w) => w.type === type).length;
          return (
            <div key={type} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && add(type)} className={`preview ${placed ? "on" : ""}`} onClick={() => add(type)} title={`Add ${v.label}`}>
              {placed > 0 && <i className="check-badge">✓</i>}
              <div style={{ width: r.width * k, height: r.height * k }}>
                <div className={`brim-widget widget w-${type} s-${size}`} style={{ width: r.width, height: r.height, transform: `scale(${k})` }} inert>
                  <div className="wbody"><C size={size} data={undefined} setData={() => {}} /></div>
                </div>
              </div>
              <span>{v.label} <small className="t3">{SIZES[size].join("×")}</small></span>
            </div>
          );
        })}
      </div>
    </>
  );
}

function Icons() {
  const [s, set] = useSettings();
  const mons = useMonitors();
  const [sel, setSel] = useState(0);
  const [desk, setDesk] = useStore<DeskData>(`desk${sel}`, EMPTY_DESK);
  const [over, setOver] = useState(false);
  const mon = mons[sel];
  const size = mon ? [mon.work_w / mon.scale, mon.work_h / mon.scale] : [1920, 1080];
  const add = (list: PathInfo[]) => {
    setDesk((d) => addPaths(d, list, size[0], size[1]));
    if (mon && list.length) void showOn(mon, "icons");
  };
  useEffect(() => backend.onDrop((paths) => void backend.call("path_info", { paths }).then(add), setOver), [sel, mon]);
  return (
    <>
      <MonitorMap sel={sel} onSel={setSel} />
      <Row label="Organise desktop icons" hint="Brim shows your Desktop as tiles and folders and hides Windows' own icons while it runs. Files are never moved or changed.">
        <Toggle on={s.desktopIcons} onChange={(desktopIcons) => set({ desktopIcons, iconsNoticeSeen: true })} />
      </Row>
      <Row label="Labels under tiles"><Toggle on={s.tileLabels} onChange={(tileLabels) => set({ tileLabels })} /></Row>
      <p className="t2">New, renamed and deleted files follow by themselves. Drag one tile onto another to make a folder; right-click any tile for "Group icons by type". Items on screens with icons turned off (Screens page) are shown on another screen.</p>
      <Row label="Group by type" hint="Puts the loose icons of this monitor into Apps, Folders, Documents, Media and Archives folders.">
        <button className="chip" onClick={() => setDesk((d) => groupByType(d, size[0], size[1], uid))}>Group now</button>
      </Row>
      <Row label={`${desk.tiles.length} tiles on monitor ${sel + 1}`} hint="Drop files from other folders here to add them as extra tiles.">
        <div className={`dropzone ${over ? "over" : ""}`}><span className="t2">Drop here</span></div>
      </Row>
    </>
  );
}

const DOCKS: [DockMode, string][] = [["off", "Off"], ["floating", "Floating dock"], ["one", "One dock"], ["islands", "Three islands"]];
const THEMES = [["brim", "Brim"], ["windows", "Windows-like"], ["frost", "Frost"], ["paper", "Paper"], ["neon", "Neon"]];

function TaskbarPage() {
  const mons = useMonitors();
  const [sel, setSel] = useState(0);
  const [bars, setBars] = useStore<BarStore>("taskbar", {});
  const [failed] = useStore<boolean>("taskbarFailed", false);
  const [pins, setPins] = useStore<string[]>("pins", DEFAULT_PINS);
  const [items, setItems] = useState<PathInfo[]>([]);
  const [s, setSettings] = useSettings();
  useEffect(() => void backend.call("desktop_items", {}).then(setItems), []);
  const mon = mons[sel];
  if (!mon) return null;
  const cfg = { ...BAR_DEFAULT, ...bars[monKey(mon)] };
  const set = (patch: Partial<BarCfg>) => setBars({ ...bars, [monKey(mon)]: { ...cfg, ...patch } });
  return (
    <>
      <p className="t2">Hide or restyle the taskbar on each monitor.</p>
      <div className="row-h between">
        <MonitorMap sel={sel} onSel={setSel} />
        <button className="chip" onClick={() => setBars(Object.fromEntries(mons.map((m) => [monKey(m), cfg])))}>Apply to all monitors</button>
      </div>
      <h3>Monitor {sel + 1} · {mon.w} × {mon.h}{mon.primary ? " · Primary" : ""}</h3>
      <div className="optcards">
        {DOCKS.map(([v, label]) => (
          <button key={v} className={cfg.dock === v ? "on" : ""} onClick={() => set({ dock: v })}>
            <span className={`mini-dock ${v}`}><i /><i /><i /></span>{label}
          </button>
        ))}
      </div>
      <Row label="Show search button" hint="Next to Start, on every monitor's dock"><Toggle on={s.dockSearch} onChange={(dockSearch) => setSettings({ dockSearch })} /></Row>
      <h3>Dock theme</h3>
      <div className="optcards">
        {THEMES.map(([v, label]) => (
          <button key={v} className={`bar-${v} ${cfg.theme === v ? "on" : ""}`} onClick={() => set({ theme: v })}><span className="island mini"><i /><i /><i /></span>{label}</button>
        ))}
      </div>
      <h3>Windows taskbar</h3>
      <Row label="Show the Windows taskbar" hint="Brim restores it when it quits, crashes or is force-closed"><Toggle on={!cfg.hide} onChange={(on) => set({ hide: !on })} /></Row>
      <Row label="Style">
        <Segmented value={cfg.style} disabled={cfg.hide} onChange={(style) => set({ style })} options={[["default", "Default"], ["transparent", "Transparent"], ["translucent", "Translucent"], ["blur", "Blur"]]} />
      </Row>
      {failed && <div className="banner">Couldn't hide the taskbar on this monitor</div>}
      <h3>Pinned apps in the dock</h3>
      {pins.map((p) => <Row key={p} label={p.startsWith("shell:") ? p.split("\\").pop()!.split("_")[0] : p.split("\\").pop()!} hint={p}><button className="chip" onClick={() => setPins(pins.filter((x) => x !== p))}>Unpin</button></Row>)}
      <div className="chips">{items.filter((i) => (i.kind === "link" || i.kind === "app") && !pins.includes(i.path)).map((i) => <button key={i.path} className="chip" onClick={() => setPins([...pins, i.path])}>+ {i.name}</button>)}</div>
      <p className="t3 cap">Brim always puts your taskbar back when it closes.</p>
    </>
  );
}

export const ACCENTS = [["saffron", "#FFB547"], ["coral", "#FF7F5C"], ["mint", "#5EE6B0"], ["sky", "#5CC8FF"], ["iris", "#9B8CFF"], ["rose", "#FF6FA5"]];

const THEME_OPTIONS: [Theme, string][] = [["oled", "OLED Black"], ["liquid", "Liquid Glass"], ["slate", "Slate"]];

function ScreensPage() {
  const mons = useMonitors();
  const [sel, setSel] = useState(0);
  const [s] = useSettings();
  const [screens, setScreens] = useStore<Screens>("screens", {});
  const [stranded, setStranded] = useState<{ index: number; desk: DeskData }[]>([]);
  useEffect(() => {
    if (!mons.length) return;
    void Promise.all([1, 2, 3].filter((i) => i >= mons.length).map(async (index) => ({ index, desk: (await backend.call("store_get", { key: `desk${index}` })) as DeskData | null })))
      .then((l) => setStranded(l.filter((x): x is { index: number; desk: DeskData } => !!x.desk?.widgets.length)));
  }, [mons]);
  const mon = mons[sel];
  if (!mon) return null;
  const cfg = screenOf(screens, mon);
  const set = (patch: ScreenCfg) => setScreens({ ...screens, [screenKey(mon)]: { ...screens[screenKey(mon)], ...patch } });
  const moveHere = async (x: { index: number; desk: DeskData }) => {
    const left = [];
    for (const w of x.desk.widgets) if (!(await addToScreen(mon, w))) left.push(w);
    await backend.call("store_set", { key: `desk${x.index}`, value: { ...x.desk, widgets: left } });
    setStranded((l) => l.filter((y) => y.index !== x.index));
  };
  return (
    <>
      <MonitorMap sel={sel} onSel={setSel} />
      <h3>Monitor {sel + 1} · {mon.w} × {mon.h}{mon.primary ? " · Primary" : ""}</h3>
      <Row label="Notch on this screen"><Toggle on={cfg.notch} onChange={(notch) => set({ notch })} /></Row>
      <Row label="Widgets on this screen"><Toggle on={cfg.widgets} onChange={(widgets) => set({ widgets })} /></Row>
      <Row label="Desktop icons on this screen"><Toggle on={cfg.icons} onChange={(icons) => set({ icons })} /></Row>
      <Row label="Theme">
        <select value={cfg.theme} onChange={(e) => set({ theme: e.target.value as Theme | "" })}>
          <option value="">Use global ({THEME_OPTIONS.find((t) => t[0] === s.theme)![1]})</option>
          {THEME_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Row>
      {stranded.map((x) => (
        <Row key={x.index} label={`${x.desk.widgets.length} widgets are on a disconnected screen`}>
          <button className="chip" onClick={() => void moveHere(x)}>Move here</button>
        </Row>
      ))}
    </>
  );
}

function Appearance() {
  const [s, set] = useSettings();
  const mons = useMonitors();
  const [unreadable, setUnreadable] = useState(false);
  useEffect(() => {
    if (mons[0]) void backend.call("wallpaper", { x: mons[0].x, y: mons[0].y }).then((w) => setUnreadable(!w));
  }, [mons]);
  return (
    <>
      <Row label="Widget theme" hint="Also applies to the notch"><Segmented value={s.theme} onChange={(theme) => set({ theme })} options={THEME_OPTIONS} /></Row>
      {s.theme === "liquid" && unreadable && <div className="banner">Wallpaper unreadable, using a frosted tint.</div>}
      <Row label="Accent colour">
        {ACCENTS.map(([id, c]) => <button key={id} className={`swatch ${s.accent === id ? "on" : ""}`} style={{ background: c }} title={id} onClick={() => set({ accent: id })} />)}
        <input type="color" value={s.customAccent} onChange={(e) => set({ accent: "custom", customAccent: e.target.value })} title="Custom colour" />
      </Row>
    </>
  );
}

function WeatherPage() {
  const [s, set] = useSettings();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Awaited<ReturnType<typeof searchCity>>>([]);
  const [error, setError] = useState("");
  const search = () => searchCity(q).then((h) => { setHits(h); setError(h.length ? "" : "No matches"); }).catch(() => setError("Search failed. Are you online?"));
  return (
    <>
      <p className="t2">Only your city or coordinates are sent to Open-Meteo.</p>
      <Row label="City" hint={s.city?.name ?? "Not set"}>
        <TextInput value={q} onChange={setQ} placeholder="Search city" onEnter={() => void search()} />
        <button className="chip on" onClick={() => void search()}>Search</button>
        {s.city && <button className="chip" onClick={() => set({ city: null })}>Clear</button>}
      </Row>
      {error && <div className="banner">{error}</div>}
      {hits.map((h, i) => <Row key={i} label={h.name} hint={h.detail}><button className="chip" onClick={() => { set({ city: { name: h.name, lat: h.lat, lon: h.lon } }); setHits([]); setQ(""); }}>Use</button></Row>)}
      <Row label="Units"><Segmented value={s.fahrenheit ? "f" : "c"} onChange={(v) => set({ fahrenheit: v === "f" })} options={[["c", "Celsius"], ["f", "Fahrenheit"]]} /></Row>
    </>
  );
}

function About() {
  return (
    <>
      <Row label="Brim 0.1" hint="A desktop organizer for Windows 11" />
      <Row label="Weather data" hint="Open-Meteo.com" />
    </>
  );
}

const BODY: Record<string, () => ReactNode> = { general: General, screens: ScreensPage, sound: Sound, notch: NotchPage, cards: Cards, widgets: Widgets, icons: Icons, taskbar: TaskbarPage, appearance: Appearance, weather: WeatherPage, about: About };

export function Settings() {
  const wanted = useTopic("page");
  const [page, setPage] = useState("general");
  useSettings();
  useEffect(() => {
    if (wanted && BODY[wanted]) setPage(wanted);
  }, [wanted]);
  useEffect(() => backend.on("page", (p: string) => BODY[p] && setPage(p)), []);
  const Body = BODY[page];
  return (
    <div className="settings">
      <nav>
        <div className="brand"><i /> brim</div>
        {PAGES.map(([id, label]) => <button key={id} className={page === id ? "on" : ""} onClick={() => setPage(id)}>{label}</button>)}
        {backend.mock && <div className="t3 cap">Browser preview: sample data. Try ?view=notch or ?view=desk</div>}
      </nav>
      <main key={page}>
        <h2>{PAGES.find((p) => p[0] === page)![1]}</h2>
        <Body />
      </main>
    </div>
  );
}
