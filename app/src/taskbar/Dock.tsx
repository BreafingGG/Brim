import { useCallback, useEffect, useRef, useState } from "react";
import { TrayPopup } from "./TrayPopup";
import { backend } from "../backend";
import { currentOutput, OutputPicker } from "../shared/audio";
import { clock, setThemeOverride, useNow, useRegion, useSettings, useStore, useTopic } from "../shared/lib";
import { screenOf, type Screens } from "../shared/screens";
import { FileIcon, Icon, Popover } from "../shared/ui";
import { BAR_DEFAULT, monKey, useMonitors, type BarStore } from "./sync";

export const DEFAULT_PINS = ["C:\\Windows\\explorer.exe", "C:\\Windows\\System32\\notepad.exe"];

export function Dock() {
  useRegion();
  const [settings] = useSettings();
  const [bars] = useStore<BarStore>("taskbar", {});
  const [pins, savePins] = useStore<string[]>("pins", DEFAULT_PINS);
  const mons = useMonitors();
  const windows = useTopic("windows") ?? [];
  const audio = useTopic("audio");
  const system = useTopic("system");
  const info = useTopic("tray");
  const now = useNow();
  const [picker, setPicker] = useState(false);
  const [trayAt, setTrayAt] = useState<number | null>(null);
  const closeTray = useCallback(() => setTrayAt(null), []);
  const [menu, setMenu] = useState<{ x: number; id: string; hwnds: number[] } | null>(null);
  const leaving = useRef(0);
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => void backend.call("path_info", { paths: pins }).then((list) => setNames(Object.fromEntries(list.map((i) => [i.path, i.name])))), [pins]);
  useEffect(() => {
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    const down = (e: PointerEvent) => !(e.target as Element).closest?.(".dockmenu") && close();
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down);
    };
  }, []);
  const mon = mons[backend.view.monitor];
  const [screens] = useStore<Screens>("screens", {});
  const theme = mon ? screenOf(screens, mon).theme : "";
  useEffect(() => setThemeOverride(theme || null), [theme]);
  if (!mon) return null;
  const cfg = { ...BAR_DEFAULT, ...bars[monKey(mon)] };
  if (cfg.dock === "off") return null;
  const open = (target: string) => void backend.call("open", { target });
  const low = (v: string | null) => (v ?? "").toLowerCase();
  const isPinned = (id: string | null) => !!id && pins.some((p) => low(p) === low(id));
  const openMenu = (e: React.MouseEvent, id: string, hwnds: number[]) => {
    e.preventDefault();
    clearTimeout(leaving.current);
    // closes by itself unless the pointer goes into it
    leaving.current = window.setTimeout(() => setMenu(null), 4000);
    setMenu({ x: e.clientX, id, hwnds });
  };

  const start = (
    <>
      <button className="dockbtn" title="Start" onClick={() => void backend.call("start_menu", {})}><Icon name="start" size={22} /></button>
      {settings.dockSearch && <button className="dockbtn" title="Search" onClick={() => open("ms-search:")}><Icon name="search" size={20} /></button>}
    </>
  );
  const apps = (
    <>
      {pins.map((p) => {
        const running = windows.filter((w) => low(w.id) === low(p));
        return (
          <button key={p} className={`dockbtn ${running.some((w) => w.active) ? "active" : ""}`} title={names[p] ?? p.split("\\").pop()}
            onContextMenu={(e) => openMenu(e, p, running.map((w) => w.hwnd))}
            onClick={() => (running.length ? void backend.call("focus_app", { hwnd: running[0].hwnd }) : open(p))}>
            <FileIcon path={p} kind="app" size={28} />{running.length > 0 && <span className="dots">{running.slice(0, 3).map((w) => <i key={w.hwnd} />)}</span>}
          </button>
        );
      })}
      {windows.filter((w) => !isPinned(w.id)).slice(0, 14).map((w) => (
        <button key={w.hwnd} className={`dockbtn ${w.active ? "active" : ""}`} title={w.title}
          onContextMenu={(e) => w.id && openMenu(e, w.id, [w.hwnd])}
          onClick={() => void backend.call("focus_app", { hwnd: w.hwnd })}>
          <FileIcon path={w.id?.startsWith("shell:") ? w.id : w.path} kind="app" size={28} /><span className="dots"><i /></span>
        </button>
      ))}
    </>
  );
  const dev = currentOutput(audio);
  // the taskbar's own flyout or menu; it needs the dock to hold the keyboard for a moment
  const netClick = (action: "left" | "right") => {
    const { hwnd, uid } = info!.icon!;
    closeTray();
    void backend.call("input_focus", { on: true })
      .then(() => backend.call("tray_click", { hwnd, uid, action }))
      .catch(() => open("ms-availablenetworks:"));
    window.setTimeout(() => void backend.call("input_focus", { on: false }), 3000);
  };
  const tray = (
    <>
      {cfg.hide && <button className={`dockbtn ${trayAt != null ? "active" : ""}`} data-popover-toggle title="Tray icons"
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPicker(false); setTrayAt(trayAt == null ? r.x + r.width / 2 : null); }}>
        <Icon name="caretup" size={18} /></button>}
      {info?.lang && <span className="docktext" title="Keyboard language">{info.lang}</span>}
      {info && (info.icon ? (
        <button className="dockbtn" title={info.icon.title} onClick={() => netClick("left")} onContextMenu={(e) => { e.preventDefault(); netClick("right"); }}>
          {info.icon.icon && <img className="neticon" src={info.icon.icon} width={18} height={18} alt="" draggable={false} />}
        </button>
      ) : (
        <button className="dockbtn" title={info.net === "none" ? "Not connected" : info.net === "wifi" ? "Wi-Fi" : "Ethernet"} onClick={() => open("ms-availablenetworks:")}>
          <Icon name={info.net === "wifi" ? "wifi" : info.net === "none" ? "nonet" : "ethernet"} size={18} />
        </button>
      ))}
      <button className="dockbtn" data-popover-toggle title={dev?.name ?? "Output"} onClick={() => { closeTray(); setPicker(!picker); }}>
        <Icon name={audio?.muted ? "mute" : dev?.kind ?? "volume"} size={18} />
      </button>
      {system?.battery && <span className="docktext">{system.battery.percent}%</span>}
      <button className="dockbtn docktime" title="Notifications" onClick={() => open("ms-actioncenter:")}>
        <span>{clock(now, settings.hour12)}</span><span className="t2">{now.toLocaleDateString("en-GB")}</span>
      </button>
    </>
  );
  const island = (c: React.ReactNode) => <div className="island" data-shape="" data-r="18">{c}</div>;

  return (
    <div className={`dockroot bar-${cfg.theme}`}>
      {picker && (
        <Popover className="dockpicker" onClose={() => setPicker(false)}>
          <OutputPicker audio={audio} onDone={() => setPicker(false)} />
        </Popover>
      )}
      {trayAt != null && <TrayPopup x={trayAt} onClose={closeTray} />}
      {menu && (
        <div className="popover menu dockmenu" data-shape="" data-r="14" style={{ left: Math.max(8, Math.min(menu.x - 100, window.innerWidth - 232)) }}
          onPointerEnter={() => clearTimeout(leaving.current)}
          onPointerLeave={() => (leaving.current = window.setTimeout(() => setMenu(null), 800))}
          onClick={() => setMenu(null)}>
          <button onClick={() => open(menu.id)}>{menu.hwnds.length ? "Open new window" : "Open"}</button>
          {isPinned(menu.id)
            ? <button onClick={() => savePins(pins.filter((p) => low(p) !== low(menu.id)))}>Unpin from taskbar</button>
            : <button onClick={() => savePins([...pins, menu.id])}>Pin to taskbar</button>}
          {menu.hwnds.length > 0 && <button onClick={() => void backend.call("close_windows", { hwnds: menu.hwnds })}>{menu.hwnds.length > 1 ? "Close all windows" : "Close window"}</button>}
          <button onClick={() => setMenu(null)}>Cancel</button>
        </div>
      )}
      <div className={`docks ${cfg.dock}`}>
        {cfg.dock === "floating" && <>
          {/* Start alone in the corner: narrow, so it stays clear of what other tools draw on the strip */}
          <div className="corner left">{island(start)}</div>
          <div className="middle" onWheel={(e) => ((e.currentTarget.firstElementChild as HTMLElement).scrollLeft += e.deltaY)}>{island(apps)}</div>
          <div className="corner">{island(tray)}</div>
        </>}
        {cfg.dock === "one" && island(<>{start}<i className="sep" />{apps}<i className="sep" />{tray}</>)}
        {cfg.dock === "islands" && <>{island(start)}{island(apps)}{island(tray)}</>}
      </div>
    </div>
  );
}
