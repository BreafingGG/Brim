/** First-run setup (DESIGN 7). Nothing reaches the desktop before Finish. */
import { useEffect, useState } from "react";
import { backend, type Monitor } from "../backend";
import { CATALOG, gridSize, widgetRect, type DeskData, type TileItem } from "../desk/model";
import { WIDGETS } from "../desk/widgets";
import { CARDS } from "../notch/cards";
import { ACCENTS, MonitorMap } from "../settings/Settings";
import { clock, setThemeOverride, uid, useNow, useSettings, type Theme } from "../shared/lib";
import { screenKey, screenOf, type Screens } from "../shared/screens";
import { TextInput, Toggle } from "../shared/ui";
import { searchCity } from "../shared/weather";
import { useMonitors } from "../taskbar/sync";
import { countPicked, layout, RECOMMENDED, RECOMMENDED_CARDS, recommendedPicks, type Picks } from "./plan";

const STEPS = ["Welcome", "Look", "Screens", "Widgets", "Notch cards", "Weather", "Done"];
const LOOKS: [Theme, string, string][] = [["oled", "OLED Black", "True black, no glow"], ["liquid", "Liquid Glass", "Your wallpaper, frosted"]];

interface Choices {
  theme: Theme;
  accent: string;
  screens: { notch: boolean; widgets: boolean }[];
  picks: Picks;
  icons: boolean;
  autostart: boolean;
  cards: string[];
  city: { name: string; lat: number; lon: number } | null;
}

async function read<T>(key: string): Promise<T | null> {
  return (await backend.call("store_get", { key })) as T | null;
}

/** What is on the desktop now, or the recommended set on a first run. */
async function current(mons: Monitor[], theme: Theme, accent: string, city: Choices["city"], icons: boolean, autostart: boolean) {
  const screens = (await read<Screens>("screens")) ?? {};
  const desks = await Promise.all(mons.map((m) => read<DeskData>(`desk${m.index}`)));
  // widgets added by hand count as set up too, so Finish never drops them
  const done = !!(await read("setup")) || desks.some((d) => d?.widgets.length);
  const chosen = mons.map((m) => ({ notch: screenOf(screens, m).notch, widgets: screenOf(screens, m).widgets }));
  const targets = chosen.map((s, i) => (s.widgets ? i : -1)).filter((i) => i >= 0);
  let picks = recommendedPicks(targets);
  if (done) {
    picks = {};
    desks.forEach((d, i) => d?.widgets.forEach((w) => {
      picks[w.type] ??= { size: w.size, screens: [] };
      if (!picks[w.type].screens.includes(i)) picks[w.type].screens.push(i);
    }));
  }
  const cards = (done && (await read<string[]>("cards"))) || RECOMMENDED_CARDS;
  return { choices: { theme, accent, screens: chosen, picks, cards, city, icons, autostart }, rerun: done };
}

async function apply(mons: Monitor[], c: Choices, rerun: boolean) {
  const set = (key: string, value: unknown) => backend.call("store_set", { key, value });
  const screens = (await read<Screens>("screens")) ?? {};
  mons.forEach((m, i) => (screens[screenKey(m)] = { ...screens[screenKey(m)], ...c.screens[i]}));
  const apps: TileItem[] = (await backend.call("desktop_items", {}))
    .filter((i) => i.kind === "link" || i.kind === "app")
    .map((i) => ({ id: i.path, name: i.name, path: i.path, kind: i.kind }));
  const old = await Promise.all(mons.map(async (m) => (await read<DeskData>(`desk${m.index}`)) ?? { widgets: [], tiles: [] }));
  const grids = mons.map((m) => gridSize(m.work_w / m.scale, m.work_h / m.scale));
  const desks = layout(c.picks, old, grids, apps, uid);
  await set("settings", { ...(await read<object>("settings")), theme: c.theme, accent: c.accent, city: c.city, desktopIcons: c.icons, startWithWindows: c.autostart, iconsNoticeSeen: true });
  await set("screens", screens);
  for (let i = 0; i < desks.length; i++) await set(`desk${mons[i].index}`, desks[i]);
  await set("cards", c.cards);
  await set("setup", { at: rerun ? 0 : Date.now() });
}

export function Wizard() {
  const mons = useMonitors();
  const now = useNow();
  const [settings, , ready] = useSettings();
  const [step, setStep] = useState(0);
  const [c, setC] = useState<Choices | null>(null);
  const [rerun, setRerun] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState(0);
  const [wall, setWall] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || !mons.length || c) return;
    void current(mons, settings.theme, settings.accent, settings.city, settings.desktopIcons, settings.startWithWindows).then((r) => {
      setC(r.choices);
      setRerun(r.rerun);
    });
    void backend.call("wallpaper", { x: mons[0].x, y: mons[0].y }).then((w) => setWall(w?.image ?? null));
  }, [ready, mons]);

  // the accent previews inside this window only
  useEffect(() => {
    if (c) document.documentElement.dataset.accent = c.accent;
  }, [c?.accent]);

  // the widget previews follow the look being picked
  useEffect(() => {
    if (c) setThemeOverride(c.theme);
  }, [c?.theme]);

  if (!c) return <div className="wizard" />;
  const patch = (p: Partial<Choices>) => setC({ ...c, ...p });
  const nothing = c.screens.every((s) => !s.notch && !s.widgets);
  const widgetScreens = c.screens.map((s, i) => (s.widgets ? i : -1)).filter((i) => i >= 0);
  const close = () => void backend.call("close_wizard", {});
  const finish = async (choices: Choices) => {
    setBusy(true);
    await apply(mons, choices, rerun);
    close();
  };
  // skipping a first run takes the recommended set; skipping a re-run changes nothing
  const skip = () => {
    if (rerun) return close();
    void finish({
      ...c, theme: "liquid", cards: RECOMMENDED_CARDS,
      screens: mons.map((m) => ({ notch: true, widgets: m.primary })),
      picks: recommendedPicks([0]),
    });
  };

  /** 1 -> 2 -> 1+2, over the screens that have widgets. */
  const cycle = (type: string) => {
    const options = [...widgetScreens.map((i) => [i]), ...(widgetScreens.length > 1 ? [widgetScreens] : [])];
    const at = options.findIndex((o) => o.join() === c.picks[type].screens.join());
    patch({ picks: { ...c.picks, [type]: { ...c.picks[type], screens: options[(at + 1) % options.length] ?? [] } } });
  };
  const toggle = (type: string) => {
    const picks = { ...c.picks };
    if (picks[type]) delete picks[type];
    else picks[type] = { size: RECOMMENDED[type] ?? CATALOG[type].sizes[0], screens: widgetScreens.slice(0, 1) };
    patch({ picks });
  };

  return (
    <div className="wizard">
      <header>
        <div className="steps" title={STEPS[step]}>{STEPS.map((s, i) => <i key={s} className={i === step ? "on" : ""} />)}</div>
        <span className="grow" />
        <button className="link" disabled={busy} onClick={skip}>Skip setup</button>
      </header>
      <main key={step}>
        {step === 0 && (
          <div className="welcome"><i className="mark" /><h2>Welcome to Brim</h2><p className="t2">A quick setup: choose the look, the screens and the widgets.</p></div>
        )}
        {step === 1 && <>
          <h2>Look</h2>
          <div className="looks">
            {LOOKS.map(([id, label, hint]) => (
              <button key={id} className={`look ${id} ${c.theme === id ? "on" : ""}`} onClick={() => patch({ theme: id })}>
                <span className="scene" style={wall ? { backgroundImage: `url(${wall})` } : undefined}>
                  <span className="sample">{wall && id === "liquid" && <span className="frost" style={{ backgroundImage: `url(${wall})` }} />}<b>{clock(now, settings.hour12)}</b><small>{now.toLocaleDateString("en-US", { weekday: "long" })}</small></span>
                </span>
                <span>{label}<small className="t2"> · {hint}</small></span>
              </button>
            ))}
          </div>
          <div className="row-h">
            {ACCENTS.map(([id, colour]) => <button key={id} className={`swatch ${c.accent === id ? "on" : ""}`} style={{ background: colour }} title={id} onClick={() => patch({ accent: id })} />)}
          </div>
          <p className="t3 cap">You can switch any time from the tray.</p>
        </>}
        {step === 2 && <>
          <h2>Screens</h2>
          <MonitorMap sel={sel} onSel={setSel} />
          {mons.map((m, i) => (
            <div key={i} className="srow">
              <div className="grow">Monitor {i + 1} <span className="t2 cap">{m.w} × {m.h}{m.primary ? " · Primary" : ""}</span></div>
              {(["notch", "widgets"] as const).map((k) => (
                <label key={k} className="row-h"><span className="cap">{k === "notch" ? "Notch" : "Widgets"}</span>
                  <Toggle on={c.screens[i][k]} onChange={(on) => {
                    const screens = c.screens.map((s, j) => (j === i ? { ...s, [k]: on } : s));
                    // keep every pick on a screen that still has widgets
                    const ok = screens.map((s, j) => (s.widgets ? j : -1)).filter((j) => j >= 0);
                    const picks = Object.fromEntries(Object.entries(c.picks).map(([t, p]) => {
                      const kept = p.screens.filter((s) => ok.includes(s));
                      return [t, { ...p, screens: kept.length ? kept : ok.slice(0, 1) }];
                    }));
                    patch({ screens, picks });
                  }} />
                </label>
              ))}
            </div>
          ))}
          <div className="srow">
            <div className="grow">Organise desktop icons into app folders
              <div className="t2 cap">Brim shows your Desktop as tiles and folders, and hides Windows' own icons while it runs. Files stay where they are.</div>
            </div>
            <Toggle on={c.icons} onChange={(icons) => patch({ icons })} />
          </div>
          {nothing && <div className="banner">Turn on something for at least one screen</div>}
        </>}
        {step === 3 && <>
          <h2>Widgets</h2>
          <div className="row-h">
            <span className="t2 grow">{widgetScreens.length ? `${countPicked(c.picks)} selected` : "No screen has widgets turned on"}</span>
            <button className="link" onClick={() => patch({ picks: recommendedPicks(widgetScreens) })}>Reset to recommended</button>
          </div>
          <div className="gallery pick">
            {Object.entries(CATALOG).map(([type, v]) => {
              const size = c.picks[type]?.size ?? RECOMMENDED[type] ?? v.sizes[0];
              const r = widgetRect({ x: 0, y: 0, size });
              const k = Math.min(0.5, 150 / r.width);
              const C = WIDGETS[type];
              const p = c.picks[type];
              return (
                <div key={type} className={`preview ${p ? "on" : ""}`}>
                  <div className="pickbtn" role="button" tabIndex={0} aria-pressed={!!p} title={v.label} onClick={() => toggle(type)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle(type))}>
                    <div style={{ width: r.width * k, height: r.height * k }}>
                      <div className={`brim-widget widget w-${type} s-${size}`} style={{ width: r.width, height: r.height, transform: `scale(${k})` }} inert>
                        <div className="wbody"><C size={size} data={undefined} setData={() => {}} /></div>
                      </div>
                    </div>
                    <span>{v.label}{type === "launch" && " ×4"}</span>
                  </div>
                  {p && <i className="check-badge">✓</i>}
                  {p && mons.length > 1 && <button className="monchip" title="Which screen" onClick={() => cycle(type)}>{p.screens.map((s) => s + 1).join("+")}</button>}
                </div>
              );
            })}
          </div>
        </>}
        {step === 4 && <>
          <h2>Notch cards</h2>
          <p className="t2">What the Now tab shows.</p>
          <div className="chips">
            {Object.entries(CARDS).map(([id, card]) => (
              <button key={id} className={`chip ${c.cards.includes(id) ? "on" : ""}`}
                onClick={() => patch({ cards: c.cards.includes(id) ? c.cards.filter((x) => x !== id) : [...c.cards, id] })}>{card.label}</button>
            ))}
          </div>
        </>}
        {step === 5 && <City value={c.city} onChange={(city) => patch({ city })} />}
        {step === 6 && <>
          <h2>Ready</h2>
          <div className="srow"><div className="grow">Theme</div><span>{LOOKS.find((l) => l[0] === c.theme)?.[1] ?? "Slate"}</span></div>
          {c.screens.map((s, i) => <div key={i} className="srow"><div className="grow">Monitor {i + 1}</div><span>{[s.notch && "Notch", s.widgets && "Widgets"].filter(Boolean).join(" and ") || "Nothing"}</span></div>)}
          <div className="srow"><div className="grow">Widgets</div><span>{countPicked(c.picks)}</span></div>
          <div className="srow"><div className="grow">Notch cards</div><span>{c.cards.length}</span></div>
          <div className="srow"><div className="grow">Weather</div><span>{c.city?.name ?? "Not set"}</span></div>
          <div className="srow"><div className="grow">Start with Windows</div><Toggle on={c.autostart} onChange={(autostart) => patch({ autostart })} /></div>
        </>}
      </main>
      <footer>
        {step > 0 && <button className="link" onClick={() => setStep(step - 1)}>Back</button>}
        <span className="grow" />
        {step < 6
          ? <button className="primary" disabled={step === 2 && nothing} onClick={() => setStep(step + 1)}>{step === 0 ? "Start" : "Next"}</button>
          : <button className="primary" disabled={busy} onClick={() => void finish(c)}>Finish</button>}
      </footer>
    </div>
  );
}

function City({ value, onChange }: { value: Choices["city"]; onChange: (v: Choices["city"]) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Awaited<ReturnType<typeof searchCity>>>([]);
  const [error, setError] = useState("");
  const search = () => searchCity(q).then((h) => { setHits(h); setError(h.length ? "" : "No matches"); }).catch(() => setError("Search failed. Are you online?"));
  return (
    <>
      <h2>Weather</h2>
      <p className="t2">Optional. Only your city or coordinates are sent to Open-Meteo.</p>
      <div className="row-h">
        <TextInput className="grow" value={q} onChange={setQ} placeholder="Search city" onEnter={() => void search()} />
        <button className="chip on" onClick={() => void search()}>Search</button>
      </div>
      {value && <div className="srow"><div className="grow">{value.name}</div><button className="chip" onClick={() => onChange(null)}>Clear</button></div>}
      {error && <div className="banner">{error}</div>}
      {hits.map((h, i) => <button key={i} className="listrow" onClick={() => { onChange({ name: h.name, lat: h.lat, lon: h.lon }); setHits([]); setQ(""); }}>{h.name} <span className="t3 cap">{h.detail}</span></button>)}
    </>
  );
}
