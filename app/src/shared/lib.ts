/** Hooks, formatting and settings shared by every window. */
import { useCallback, useEffect, useRef, useState } from "react";
import { backend, type Shape, type Topics } from "../backend";

export function useTopic<K extends keyof Topics>(topic: K): Topics[K] | undefined {
  const [v, set] = useState<Topics[K]>();
  useEffect(() => {
    let live = false;
    const off = backend.on(topic, (p) => {
      live = true;
      set(p);
    });
    void backend.call("state", { topic }).then((p) => !live && p !== null && set(p as Topics[K]));
    return off;
  }, [topic]);
  return v;
}

/** A persisted value, kept in sync between all windows. */
export function useStore<T>(key: string, fallback: T): [T, (next: T | ((v: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(fallback);
  const [ready, setReady] = useState(false);
  const ref = useRef(value);
  ref.current = value;
  useEffect(() => {
    const apply = (v: unknown) => {
      const next = (v ?? fallback) as T;
      ref.current = next;
      setValue(next);
    };
    const off = backend.on("store", (e: { key: string; value: unknown }) => e.key === key && apply(e.value));
    void backend.call("store_get", { key }).then((v) => {
      apply(v);
      setReady(true);
    });
    return off;
  }, [key]);
  const save = useCallback(
    (next: T | ((v: T) => T)) => {
      const v = typeof next === "function" ? (next as (v: T) => T)(ref.current) : next;
      ref.current = v;
      setValue(v);
      void backend.call("store_set", { key, value: v });
    },
    [key],
  );
  return [value, save, ready];
}

export type Theme = "oled" | "liquid" | "slate";
/** Older saved names map to the current themes. */
export const themeName = (t: string | undefined): Theme => (t === "black" || t === "oled" ? "oled" : t === "slate" ? "slate" : "liquid");

// a monitor may override the global theme (DESIGN 8)
let globalTheme: Theme = "liquid";
let override: Theme | null = null;
const themeListeners = new Set<() => void>();
function paintTheme() {
  const t = override ?? globalTheme;
  for (const name of ["oled", "liquid", "slate"] as const) document.documentElement.classList.toggle(`theme-${name}`, t === name);
  themeListeners.forEach((f) => f());
}
export function setThemeOverride(t: Theme | null) {
  override = t;
  paintTheme();
}
export function useEffectiveTheme(): Theme {
  const [t, set] = useState<Theme>(override ?? globalTheme);
  useEffect(() => {
    const f = () => set(override ?? globalTheme);
    themeListeners.add(f);
    f();
    return () => void themeListeners.delete(f);
  }, []);
  return t;
}

export interface Settings {
  theme: Theme;
  accent: string;
  customAccent: string;
  openOnHover: boolean;
  hideWhenIdle: boolean;
  hour12: boolean;
  quickSwitch: boolean;
  gameMode: boolean;
  hotkey: string;
  hotkeyPair: string[];
  tileLabels: boolean;
  /** Brim shows the Desktop's icons and hides Explorer's own while it runs. */
  desktopIcons: boolean;
  startWithWindows: boolean;
  iconsNoticeSeen?: boolean;
  dockSearch: boolean;
  city: { name: string; lat: number; lon: number } | null;
  fahrenheit: boolean;
  off: string[]; // disabled pill activities
  hintDismissed?: boolean;
}

export const defaults: Settings = {
  theme: "liquid", accent: "saffron", customAccent: "#ffb547", openOnHover: true, hideWhenIdle: false,
  hour12: false, quickSwitch: false, gameMode: true, hotkey: "O", hotkeyPair: ["", ""], tileLabels: true, desktopIcons: true, startWithWindows: true, dockSearch: false,
  city: null, fahrenheit: false, off: [],
};

export function useSettings() {
  const [stored, save, ready] = useStore<Partial<Settings>>("settings", {});
  const settings: Settings = { ...defaults, ...stored, theme: themeName(stored.theme) };
  const update = (patch: Partial<Settings>) => save((v) => ({ ...v, ...patch }));
  useEffect(() => {
    const root = document.documentElement;
    globalTheme = settings.theme;
    paintTheme();
    root.dataset.accent = settings.accent;
    const custom = settings.accent === "custom" ? settings.customAccent : null;
    for (const [k, v] of [["--accent", custom], ["--accent-weak", custom && custom + "29"], ["--accent-grad", custom]] as const) {
      if (v) root.style.setProperty(k, v);
      else root.style.removeProperty(k);
    }
  }, [settings.theme, settings.accent, settings.customAccent]);
  return [settings, update, ready] as const;
}

export function useNow(ms = 1000) {
  const [now, set] = useState(() => new Date());
  useEffect(() => {
    // on the boundary, so clocks change on time and all windows wake together
    let t = 0;
    const next = () => (t = window.setTimeout(() => {
      set(new Date());
      next();
    }, ms - (Date.now() % ms) + 5));
    set(new Date());
    next();
    return () => clearTimeout(t);
  }, [ms]);
  return now;
}

const samples: Record<string, number[]> = {};
// recorded from start-up, so a sparkline is already filled when a card opens
backend.on("system", (s: Topics["system"]) => {
  const values = {
    cpu: s.cpu, gpu: s.gpu, mem: (s.mem_used / s.mem_total) * 100, net: s.net_down,
    disk: s.disk_used != null && s.disk_total ? (s.disk_used / s.disk_total) * 100 : null,
  };
  for (const [k, v] of Object.entries(values)) if (v != null) samples[k] = [...(samples[k] ?? []).slice(-119), v];
});

export function useHistory(key: "cpu" | "gpu" | "mem" | "net" | "disk", n = 60): number[] {
  const [, redraw] = useState(0);
  useEffect(() => backend.on("system", () => redraw((x) => x + 1)), []);
  return (samples[key] ?? []).slice(-n);
}

/**
 * Tells the native side which parts of this window exist. Everything outside
 * the elements marked `data-shape` is click-through. `data-shape="full"`
 * anywhere (dragging, edit mode) takes the whole window.
 */
export function useRegion() {
  useEffect(() => {
    let last = "";
    const tick = () => {
      let shapes: Shape[] | null = null;
      if (!document.querySelector('[data-shape="full"]')) {
        shapes = [];
        for (const el of document.querySelectorAll<HTMLElement>("[data-shape]")) {
          const r = el.getBoundingClientRect();
          const pad = Number(el.dataset.pad ?? 0);
          if (r.width < 1 || r.height < 1) continue;
          shapes.push({
            x: Math.floor(r.x - pad), y: Math.floor(r.y - (el.dataset.shape === "flat" ? 0 : pad)),
            w: Math.ceil(r.width + pad * 2), h: Math.ceil(r.height + pad * (el.dataset.shape === "flat" ? 1 : 2)),
            r: Number(el.dataset.r ?? 0) + pad, flat_top: el.dataset.shape === "flat",
          });
        }
      }
      const key = JSON.stringify(shapes) + window.devicePixelRatio;
      if (key !== last) {
        last = key;
        void backend.call("region", { shapes });
      }
    };
    // Measured when something can have moved, not on a clock: once per change,
    // and every frame for the length of a transition or animation.
    let frame = 0;
    let until = 0;
    const run = () => {
      tick();
      frame = performance.now() < until ? requestAnimationFrame(run) : 0;
    };
    const schedule = () => void (frame ||= requestAnimationFrame(run));
    const moving = () => {
      until = performance.now() + 500;
      schedule();
    };
    const seen = new MutationObserver(schedule);
    seen.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const sized = new ResizeObserver(schedule);
    sized.observe(document.body);
    const events: [string, () => void][] = [["transitionrun", moving], ["animationstart", moving], ["transitionend", schedule], ["animationend", schedule], ["scroll", schedule], ["load", schedule], ["resize", moving]];
    for (const [e, f] of events) window.addEventListener(e, f, true);
    tick();
    const safety = setInterval(tick, 1000);
    return () => {
      seen.disconnect();
      sized.disconnect();
      for (const [e, f] of events) window.removeEventListener(e, f, true);
      cancelAnimationFrame(frame);
      clearInterval(safety);
    };
  }, []);
}

export const clock = (d: Date, hour12 = false, seconds = false) =>
  d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hour12 });

export const mmss = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor(t / 60) % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : String(m)) + ":" + String(t % 60).padStart(2, "0");
};

export function bytes(n: number) {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
}

/** Time left, in words. */
export const hoursMinutes = (s: number) => {
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${m} m`;
};

export const uid = () => Math.random().toString(36).slice(2, 9);

export const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export interface Task { id: string; title: string; date?: string; time?: string; done: boolean }
export const taskDate = (t: Task) => (t.date ? new Date(`${t.date}T${t.time ?? "23:59"}`) : null);

export interface Profile { id: string; name: string; output: string; volume: number; micMuted: boolean }

export async function applyProfile(p: Profile) {
  await backend.call("set_output", { id: p.output });
  // the volume belongs to the new default device, so set it after the switch
  await backend.call("volume", { value: p.volume });
  await backend.call("mic_mute", { muted: p.micMuted });
}
