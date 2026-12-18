/** Icons (our own 24-grid line set) and small controls. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { backend } from "../backend";

const P: Record<string, string> = {
  clock: "M12 3a9 9 0 100 18 9 9 0 000-18M12 7v5l3 2",
  tray: "M4 13l2.5-8h11L20 13v6H4zM4 13h5l1 2h4l1-2h5",
  clipboard: "M9 4h6v3H9zM9 5H6v15h12V5h-3M9 12h6M9 16h4",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14M20 20l-4-4",
  gauge: "M4 18a9 9 0 1116 0M12 15l4-5",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  gear: "M12 9a3 3 0 100 6 3 3 0 000-6M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1",
  prev: "M7 5v14M18 6l-8 6 8 6z",
  next: "M17 5v14M6 6l8 6-8 6z",
  play: "M8 5l11 7-11 7z",
  pause: "M8 5v14M16 5v14",
  shuffle: "M4 7h3c5 0 5 10 10 10h3M4 17h3c2 0 3-1.5 4-3.5M13 10c1-2 2-3 4-3h3M18 5l2 2-2 2M18 15l2 2-2 2",
  repeat: "M5 11V9a3 3 0 013-3h11M16 3l3 3-3 3M19 13v2a3 3 0 01-3 3H5M8 21l-3-3 3-3",
  volume: "M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 010 6M19 7a8 8 0 010 10",
  mute: "M4 9h4l5-4v14l-5-4H4zM16 9l5 6M21 9l-5 6",
  mic: "M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3M6 11a6 6 0 0012 0M12 17v4",
  micoff: "M9 7V6a3 3 0 016 0v5M15 14a3 3 0 01-6-3M6 11a6 6 0 0010 4.5M12 17v4M4 4l16 16",
  outputs: "M3 9h3l4-3v12l-4-3H3zM13 7h8M13 12h8M13 17h8",
  speakers: "M6 3h12v18H6zM12 11a3.5 3.5 0 100 7 3.5 3.5 0 000-7M12 6.5v.5",
  headphones: "M4 18v-6a8 8 0 0116 0v6M4 14h3v6H4zM17 14h3v6h-3z",
  headset: "M4 17v-5a8 8 0 0116 0v5M4 13h3v5H4zM17 13h3v5h-3zM19 18c0 2-3 3-6 3",
  monitor: "M3 5h18v11H3zM9 20h6M12 16v4",
  digital: "M4 8h16v8H4zM8 12h.5M12 12h.5M16 12h.5",
  bluetooth: "M7 8l10 8-5 4V4l5 4-10 8",
  mouse: "M12 3a6 6 0 00-6 6v6a6 6 0 0012 0V9a6 6 0 00-6-6M12 7v3",
  keyboard: "M3 7h18v10H3zM7 11h.5M11 11h.5M15 11h.5M7 14h10",
  device: "M5 5h14v14H5zM9 9h6v6H9z",
  plug: "M9 3v5M15 3v5M7 8h10v3a5 5 0 01-10 0zM12 16v5",
  net: "M5 20v-6M10 20v-9M15 20V7M19 8V3M16.5 5.5L19 3l2.5 2.5",
  gpu: "M3 7h18v10H3zM9 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5M15 10h3M15 14h3M6 17v3",
  chip: "M7 7h10v10H7zM10 10h4v4h-4zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  memory: "M3 8h18v8H3zM7 11v2M11 11v2M15 11v2M6 16v3M18 16v3",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  check: "M5 13l4 4L19 7",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v5M16 3v5",
  battery: "M3 8h16v8H3zM21 11v2",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4",
  terminal: "M4 5h16v14H4zM7 9l3 3-3 3M13 15h4",
  globe: "M12 3a9 9 0 100 18 9 9 0 000-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  sun: "M12 8a4 4 0 100 8 4 4 0 000-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2",
  moon: "M19 14A8 8 0 0110 5a8 8 0 109 9z",
  cloud: "M7 18a4 4 0 010-8 5.5 5.5 0 0110.6 1.2A3.5 3.5 0 0117 18z",
  cloudsun: "M8 4v1.5M3 9h1.5M4.5 5.5l1 1M11 8.5A3.5 3.5 0 006 11M9 20a3.5 3.5 0 010-7 4.5 4.5 0 018.7 1A3 3 0 0117 20z",
  rain: "M7 15a4 4 0 010-8 5.5 5.5 0 0110.6 1.2A3.5 3.5 0 0117 15zM8 18l-1 3M13 18l-1 3M18 18l-1 3",
  snow: "M7 14a4 4 0 010-8 5.5 5.5 0 0110.6 1.2A3.5 3.5 0 0117 14zM8 18h.5M12 20h.5M16 18h.5",
  storm: "M7 14a4 4 0 010-8 5.5 5.5 0 0110.6 1.2A3.5 3.5 0 0117 14M13 12l-3 5h4l-3 5",
  fog: "M4 9h16M6 13h14M4 17h13",
  folder: "M3 6h6l2 2h10v11H3z",
  close: "M6 6l12 12M18 6L6 18",
  wifi: "M3 9a13 13 0 0118 0M6 12.5a8.5 8.5 0 0112 0M9 16a4 4 0 016 0M12 19h.1",
  plus: "M12 5v14M5 12h14",
  chevron: "M7 10l5 5 5-5",
  left: "M14 6l-6 6 6 6",
  right: "M10 6l6 6-6 6",
  flame: "M12 3c1 4 6 6 6 11a6 6 0 01-12 0c0-3 2-4 2-6 2 1 3 2 3 4 1-2 2-5 1-9z",
  note: "M9 18V5l10-2v13M9 18a3 3 0 11-3-3 3 3 0 013 3M19 16a3 3 0 11-3-3 3 3 0 013 3",
  start: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  reset: "M5 12a7 7 0 107-7H7M10 2L7 5l3 3",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  ethernet: "M3 4h13v10H3zM6 18h7M9.5 14v4M19 10v6M17 16h4v4h-4z",
  nonet: "M3 4h13v10H3zM6 18h7M9.5 14v4M16 15l6 6M22 15l-6 6",
  caretup: "M6 15l6-6 6 6",
  external: "M14 4h6v6M20 4l-9 9M18 14v5H5V6h5",
};

export function Icon({ name, size = 16, fill, style }: { name: string; size?: number; fill?: boolean; style?: CSSProperties }) {
  return (
    <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden="true">
      <path d={P[name] ?? P.device} />
    </svg>
  );
}

const unit = (v: number) => Math.min(1, Math.max(0, v));
/** Value under the pointer; the last 2% at either end count as the end. */
export const slideValue = (x: number, left: number, width: number) => {
  const v = unit((x - left) / Math.max(1, width));
  return v <= 0.02 ? 0 : v >= 0.98 ? 1 : v;
};

/**
 * Press-and-drag slider (DESIGN 10). `onChange` is throttled to 30 Hz with a
 * final write on release; `onScrub` follows every move (for labels).
 */
export function Slider({ value, onChange, onCommit, onScrub, className = "", disabled, wheel = true }: {
  value: number; onChange?: (v: number) => void; onCommit?: (v: number) => void; onScrub?: (v: number | null) => void;
  className?: string; disabled?: boolean; wheel?: boolean;
}) {
  // the value shown while dragging, and for 300ms after so polling cannot fight it
  const [hold, setHold] = useState<number | null>(null);
  const [active, setActive] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ offset: number; value: number; sent: number } | null>(null);
  const timer = useRef(0);
  const v = unit(hold ?? value);

  const release = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHold(null), 300);
  };
  const set = (next: number) => {
    setHold(next);
    onChange?.(next);
    onCommit?.(next);
    release();
  };
  const at = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return slideValue(x - drag.current!.offset, r.left, r.width);
  };
  const end = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setActive(false);
    onChange?.(d.value);
    onCommit?.(d.value);
    onScrub?.(null);
    release();
  };
  const live = useRef({ v, set, disabled, wheel });
  live.current = { v, set, disabled, wheel };
  useEffect(() => {
    const el = root.current!;
    // not passive, so a list behind the slider does not scroll as well
    const onWheel = (e: WheelEvent) => {
      const l = live.current;
      if (!l.wheel || l.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      l.set(unit(l.v - Math.sign(e.deltaY) * 0.02));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      clearTimeout(timer.current);
    };
  }, []);

  return (
    <div ref={root}
      className={`slider ${className} ${disabled ? "disabled" : ""} ${active ? "dragging" : ""}`}
      role="slider" tabIndex={disabled ? -1 : 0} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}
      // a background window only hears the mouse inside its shape: claim it all while dragging
      data-shape={active ? "full" : undefined}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        clearTimeout(timer.current);
        const r = track.current!.getBoundingClientRect();
        const onThumb = (e.target as HTMLElement).classList.contains("thumb");
        drag.current = { offset: onThumb ? e.clientX - (r.left + v * r.width) : 0, value: v, sent: 0 };
        setActive(true);
        if (!onThumb) {
          drag.current.value = at(e.clientX);
          drag.current.sent = Date.now();
          onChange?.(drag.current.value);
        }
        setHold(drag.current.value);
        onScrub?.(drag.current.value);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        // the button was released somewhere we could not hear it
        if (!(e.buttons & 1)) return end();
        d.value = at(e.clientX);
        setHold(d.value);
        onScrub?.(d.value);
        if (Date.now() - d.sent >= 33) {
          d.sent = Date.now();
          onChange?.(d.value);
        }
      }}
      onPointerUp={(e) => {
        if (drag.current) drag.current.value = at(e.clientX);
        setHold(drag.current?.value ?? null);
        end();
      }}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (disabled) return;
        const step = e.shiftKey ? 0.1 : 0.01;
        const next = ({ ArrowLeft: v - step, ArrowDown: v - step, ArrowRight: v + step, ArrowUp: v + step, PageDown: v - 0.1, PageUp: v + 0.1, Home: 0, End: 1 } as Record<string, number>)[e.key];
        if (next === undefined) return;
        e.preventDefault();
        set(unit(next));
      }}
    >
      <div className="track" ref={track}><div className="sfill" style={{ width: `${v * 100}%` }} /></div>
      <div className="thumbrail"><div className="thumb" style={{ left: `${v * 100}%` }} /></div>
    </div>
  );
}

// B3: focus changes go to the native side strictly in order
let focusQueue: Promise<unknown> = Promise.resolve();
const inputFocus = (on: boolean) => (focusQueue = focusQueue.then(() => backend.call("input_focus", { on })).catch(() => {}));
export const takeKeyboard = () => inputFocus(true);
/** Gives the keyboard back, unless it only moved on to another field. */
export const releaseKeyboard = () =>
  void setTimeout(() => {
    if (!document.activeElement?.classList.contains("field")) void inputFocus(false);
  }, 100);

/** Text field. The window takes the keyboard only while it is focused. */
export function TextInput({ value, onChange, onEnter, onKey, placeholder, className = "", multiline, type }: {
  value: string; onChange: (v: string) => void; onEnter?: () => void; onKey?: (e: React.KeyboardEvent) => void;
  placeholder?: string; className?: string; multiline?: boolean; type?: string;
}) {
  const needsFocus = backend.view.kind !== "settings" && backend.view.kind !== "wizard";
  // a field removed while focused gets no blur event
  useEffect(() => () => void (needsFocus && releaseKeyboard()), []);
  const props = {
    className: `field ${className}`, value, placeholder, spellCheck: false,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (!needsFocus) return;
      const el = e.currentTarget;
      void inputFocus(true).then(() => el.focus());
    },
    onBlur: () => needsFocus && releaseKeyboard(),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value),
    onKeyDown: (e: React.KeyboardEvent) => {
      onKey?.(e);
      if (e.key === "Enter" && !multiline) onEnter?.();
      if (e.key === "Escape") (e.target as HTMLElement).blur();
    },
  };
  return multiline ? <textarea {...props} /> : <input type={type ?? "text"} {...props} />;
}

export function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button className={`toggle ${on ? "on" : ""}`} role="switch" aria-checked={on} onClick={() => onChange(!on)}><i /></button>;
}

export function Segmented<T extends string>({ value, options, onChange, disabled }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <div className="segmented">
      {options.map(([v, label]) => (
        <button key={v} disabled={disabled} className={v === value ? "on" : ""} onClick={() => onChange(v)}>{label}</button>
      ))}
    </div>
  );
}

export function Empty({ icon, text, action, onAction }: { icon: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <div className="empty">
      <span className="t3"><Icon name={icon} size={20} /></span>
      <span>{text}</span>
      {action && <button className="link" onClick={onAction}>{action}</button>}
    </div>
  );
}

/** A value that may be missing: never invent one. */
export function Val({ v, unit = "", why = "Not available on this PC" }: { v: number | string | null | undefined; unit?: string; why?: string }) {
  if (v === null || v === undefined) return <span className="na" title={why}>— <small>Unavailable</small></span>;
  return <>{v}{unit}</>;
}

export function Spark({ data, w = 90, h = 26, max = 100, area, points = 60 }: { data: number[]; w?: number; h?: number; max?: number; area?: boolean; points?: number }) {
  const top = max || Math.max(1, ...data);
  const step = w / (points - 1);
  const pts = data.map((v, i) => `${(w - (data.length - 1 - i) * step).toFixed(1)},${(h - 1 - (Math.min(v, top) / top) * (h - 2)).toFixed(1)}`);
  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={area ? "spark area" : "spark"}>
      {area && pts.length > 1 && <polygon points={`${pts[0].split(",")[0]},${h} ${pts.join(" ")} ${w},${h}`} />}
      <polyline points={pts.join(" ")} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const icons = new Map<string, string | null>();
/** The real shell icon of a path, with a drawn glyph as fallback. */
export function FileIcon({ path, kind, size = 32 }: { path?: string | null; kind?: string; size?: number }) {
  const [src, set] = useState(path ? icons.get(path) : null);
  useEffect(() => {
    if (!path) return set(null);
    if (icons.has(path)) return set(icons.get(path));
    void backend.call("icon", { path }).then((s) => {
      icons.set(path, s);
      set(s);
    });
  }, [path]);
  // folders, documents and media get the app's own flat duotone glyphs
  const own = kind && kind !== "app" && kind !== "link";
  if (src && !own) return <img src={src} width={size} height={size} draggable={false} alt="" />;
  if (kind && DUO[kind]) {
    const [color, body, detail] = DUO[kind];
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ color }}>
        <path d={body} fill="currentColor" />
        <path d={detail} fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return <span style={{ color: "#5CC8FF", display: "inline-flex" }}><Icon name={kind === "link" ? "external" : "device"} size={size} /></span>;
}

/** kind: colour, filled shape, light detail lines. */
const DUO: Record<string, [string, string, string]> = {
  folder: ["var(--folder)", "M2 6a2 2 0 012-2h5l2 2h9a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2z", "M3 10h18"],
  document: ["var(--doc)", "M5 4a2 2 0 012-2h7l5 5v13a2 2 0 01-2 2H7a2 2 0 01-2-2z", "M8.5 12h7M8.5 16h5M14 3v4h4"],
  image: ["#5EE6B0", "M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2z", "M6 17l4-5 3 3 2-2 3 4M15.5 8h.1"],
  video: ["#FF6FA5", "M3 6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2z", "M10 9l5 3-5 3z"],
  music: ["#9B8CFF", "M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2z", "M10 16V8l6-1.5V14M10 16a1.5 1.5 0 11-1.5-1.5M16 14a1.5 1.5 0 11-1.5-1.5"],
  archive: ["#FF9F5C", "M4 4a2 2 0 012-2h12a2 2 0 012 2v16a2 2 0 01-2 2H6a2 2 0 01-2-2z", "M12 3v2M12 8v2M12 13v2M10.5 17h3v3h-3z"],
  recycle: ["var(--danger)", "M5 8h14l-1.2 12a2 2 0 01-2 2H8.2a2 2 0 01-2-2zM4 5h5l1-2h4l1 2h5v2H4z", "M10 11v7M14 11v7"],
  "recycle-empty": ["var(--danger)", "M5 8h14l-1.2 12a2 2 0 01-2 2H8.2a2 2 0 01-2-2zM4 5h5l1-2h4l1 2h5v2H4z", "M9 19h6"],
};

export function Art({ src, size, radius = 10 }: { src: string | null | undefined; size: number | string; radius?: number }) {
  return (
    <div className="art" style={{ width: size, height: size, borderRadius: radius }}>
      {src ? <img src={src} alt="" draggable={false} /> : <Icon name="note" size={typeof size === "number" ? Math.max(12, size * 0.45) : 32} />}
    </div>
  );
}

export function Popover({ children, className = "", onClose }: { children: ReactNode; className?: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // B8: the button that opened it closes it itself
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.("[data-popover-toggle]")) onClose();
    };
    const t = setTimeout(() => window.addEventListener("pointerdown", down), 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", down);
    };
  }, [onClose]);
  return <div ref={ref} className={`popover ${className}`} data-shape="" data-r="14">{children}</div>;
}
