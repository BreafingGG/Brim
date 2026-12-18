import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { backend, type Monitor } from "../backend";
import { media } from "../shared/audio";
import { setThemeOverride, useEffectiveTheme, useRegion, useSettings, useStore, useTopic } from "../shared/lib";
import { screenOf, type Screens } from "../shared/screens";
import { Icon } from "../shared/ui";
import { useMonitors, useTaskbarSync } from "../taskbar/sync";
import { useWallpaper, type Wall } from "../shared/wallpaper";
import { useActivity } from "./activity";
import { CARDS, DEFAULT_CARDS } from "./cards";
import { Clipboard, Performance, Search, Stash } from "./tabs";

const TABS = [["now", "clock", "Now"], ["stash", "tray", "Stash"], ["clipboard", "clipboard", "Clipboard"], ["search", "search", "Search"], ["perf", "gauge", "Performance"]] as const;
type Tab = (typeof TABS)[number][0];

/** Just long enough that a pointer passing over does not open it. */
const HOVER_MS = 70;

/** The wallpaper as it lies behind this window, which sits centred at the top of the screen. */
function glass(mon: Monitor, wall: Wall): CSSProperties {
  const [mw, mh] = [mon.w / mon.scale, mon.h / mon.scale];
  const k = Math.max(mw / wall.w, mh / wall.h);
  const left = (mon.work_x - mon.x) / mon.scale + (mon.work_w / mon.scale - window.innerWidth) / 2;
  return {
    width: window.innerWidth, height: window.innerHeight,
    backgroundImage: `url(${wall.url})`,
    backgroundSize: `${wall.w * k}px ${wall.h * k}px`,
    backgroundPosition: `${(mw - wall.w * k) / 2 - left}px ${(mh - wall.h * k) / 2}px`,
  };
}

export function Notch() {
  useRegion();
  useTaskbarSync(backend.view.monitor === 0);
  const [settings] = useSettings();
  const audio = useTopic("audio");
  const activity = useActivity();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [edit, setEdit] = useState(false);
  const [tab, setTab] = useState<Tab>("now");
  const [over, setOver] = useState(false);
  const [cards, setCards] = useStore<string[]>("cards", DEFAULT_CARDS);
  const [drag, setDrag] = useState<string | null>(null);
  const hoverTimer = useRef(0);
  const leaveTimer = useRef(0);
  const mon = useMonitors()[backend.view.monitor];
  const [screens] = useStore<Screens>("screens", {});
  const screenTheme = mon ? screenOf(screens, mon).theme : undefined;
  useEffect(() => setThemeOverride(screenTheme || null), [screenTheme]);
  // loaded up front, so it is there the moment the panel opens
  const wall = useWallpaper(mon, useEffectiveTheme() === "liquid", true);

  useEffect(() => void (open && backend.call("refresh_devices", {})), [open]);

  const close = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    setOpen(false);
    setEdit(false);
  };

  useEffect(() => backend.onDrop((paths) => {
    setOpen(true);
    setTab("stash");
    void backend.call("store_get", { key: "stash" }).then((s) =>
      backend.call("store_set", { key: "stash", value: [...new Set([...((s as string[] | null) ?? []), ...paths])] }));
  }, (on) => {
    setOver(on);
    if (on) {
      setOpen(true);
      setTab("stash");
    }
  }), []);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !(e.target as HTMLElement).classList.contains("field") && close();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const enter = () => {
    clearTimeout(leaveTimer.current);
    if (!open && settings.openOnHover) hoverTimer.current = window.setTimeout(() => setOpen(true), HOVER_MS);
  };
  const leave = () => {
    clearTimeout(hoverTimer.current);
    if (!open || pinned || edit) return;
    leaveTimer.current = window.setTimeout(() => {
      // keep it open while the user is typing or dragging a slider
      if (document.querySelector(".slider.dragging")) return leave();
      if (!document.activeElement?.classList.contains("field")) close();
    }, 500);
  };

  // measure the content so the shape can morph to it
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 200, h: 36 });
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const sliver = settings.hideWhenIdle && !open && activity.id === "idle";
  const hidden = CARDS && Object.keys(CARDS).filter((c) => c === "blank" || !cards.includes(c));

  const move = (from: string, to: string) => {
    if (from === to) return;
    const next = cards.filter((c) => c !== from);
    next.splice(cards.indexOf(to), 0, from);
    setCards(next);
  };

  return (
    <div className="notchroot">
      <div className={`shell ${open ? "open" : ""} ${sliver ? "sliver" : ""}`}
        style={{ width: sliver ? 120 : size.w, height: sliver ? 6 : size.h }}
        data-shape="flat" data-r={sliver ? 6 : open ? 22 : 18}
        onPointerEnter={enter} onPointerLeave={leave}>
        {!sliver && <><i className="shoulder l" /><i className="shoulder r" /></>}
        {wall && mon && <div className="glass"><div style={glass(mon, wall)} /></div>}
        <div className="clipper">
          {!open ? (
            <div ref={inner} className={`pill ${activity.tall ? "tall" : ""}`} key="pill"
              onClick={() => (activity.onClick ? activity.onClick() : setOpen(true))}
              onAuxClick={(e) => e.button === 1 && media("toggle")}
              onWheel={(e) => audio?.volume != null && void backend.call("volume", { value: audio.volume - Math.sign(e.deltaY) * 0.02 })}>
              <div className="pillbody" key={activity.id}>{activity.body}</div>
              {activity.progress && <span className="indet" />}
            </div>
          ) : (
            <div ref={inner} className={`panel ${edit ? "editing" : ""}`} key="panel" onContextMenu={(e) => { e.preventDefault(); setTab("now"); setEdit(true); }}>
              <header>
                {TABS.map(([id, icon, label]) => (
                  <button key={id} className={`tabbtn ${tab === id ? "on" : ""}`} title={label} onClick={() => { setTab(id); setEdit(false); }}>
                    <Icon name={icon} size={18} />{tab === id && <span>{label}</span>}
                  </button>
                ))}
                <span className="grow" />
                {tab === "now" && <button className={`tabbtn ${edit ? "on" : ""}`} title="Customise cards" onClick={() => setEdit(!edit)}><Icon name="plus" size={18} /></button>}
                <button className={`tabbtn ${pinned ? "accent" : ""}`} title={pinned ? "Unpin" : "Pin open"} onClick={() => setPinned(!pinned)}><Icon name="pin" size={18} fill={pinned} /></button>
                <button className="tabbtn" title="Settings" onClick={() => { void backend.call("settings", {}); close(); }}><Icon name="gear" size={18} /></button>
              </header>
              <div className="body">
                {tab === "now" && (
                  <div className="cards">
                    {cards.filter((c) => CARDS[c]).map((id) => {
                      const { C, wide, label } = CARDS[id];
                      return (
                        <section key={id} className={`card ${wide ? "wide" : ""} ${edit ? "editing" : ""} c-${id}`} title={edit ? `${label}: drag to reorder` : undefined}
                          draggable={false}
                          onPointerDown={() => edit && setDrag(id)}
                          onPointerEnter={() => edit && drag && move(drag, id)}
                          onPointerUp={() => setDrag(null)}>
                          <C />
                          {edit && <button className="remove" title="Remove" onPointerDown={(e) => e.stopPropagation()} onClick={() => setCards(cards.filter((c) => c !== id))}><Icon name="close" size={12} /></button>}
                        </section>
                      );
                    })}
                  </div>
                )}
                {tab === "stash" && <Stash over={over} />}
                {tab === "clipboard" && <Clipboard close={close} />}
                {tab === "search" && <Search close={close} />}
                {tab === "perf" && <Performance />}
              </div>
            </div>
          )}
        </div>
      </div>
      {open && edit && (
        <div className="addtray" data-shape="" data-r="20" onPointerEnter={enter} onPointerLeave={leave}>
          <div className="trayrow" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
          {hidden.map((id) => (
            <button key={id} className="traytile" onClick={() => setCards(id === "blank" && cards.includes("blank") ? cards.filter((c) => c !== "blank") : [...cards, id])}>
              <Icon name={CARDS[id].icon} size={20} />
              <span>{CARDS[id].label}{id === "blank" && cards.includes("blank") ? " ✓" : ""}</span>
            </button>
          ))}
          </div>
          <button className="iconbtn x" title="Done" onClick={() => setEdit(false)}><Icon name="close" /></button>
        </div>
      )}
    </div>
  );
}
