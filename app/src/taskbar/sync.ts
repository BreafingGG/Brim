/** Applies the saved taskbar choice. Runs in exactly one window (notch 0). */
import { useEffect, useState } from "react";
import { backend, type Monitor } from "../backend";
import { useStore } from "../shared/lib";

export type DockMode = "off" | "floating" | "one" | "islands";
export interface BarCfg { dock: DockMode; theme: string; hide: boolean; style: "default" | "transparent" | "translucent" | "blur" }
export const BAR_DEFAULT: BarCfg = { dock: "off", theme: "brim", hide: false, style: "default" };
export const monKey = (m: Monitor) => `${m.x},${m.y}`;
export type BarStore = Record<string, BarCfg>;

export function useMonitors() {
  const [mons, set] = useState<Monitor[]>([]);
  useEffect(() => void backend.call("monitors", {}).then(set), []);
  return mons;
}

export function useTaskbarSync(enabled: boolean) {
  const [bars, setBars, ready] = useStore<BarStore>("taskbar", {});
  const [failed, setFailed] = useStore<boolean>("taskbarFailed", false);
  const mons = useMonitors();
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const a = backend.on("taskbar-reapply", () => setNonce((n) => n + 1));
    const b = backend.on("taskbar-reset", () =>
      setBars((v) => Object.fromEntries(Object.entries(v).map(([k, c]) => [k, { ...c, hide: false, style: "default" as const }]))));
    return () => {
      a();
      b();
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !ready || !mons.length) return;
    const cfg = mons.map((m) => ({ ...BAR_DEFAULT, ...bars[monKey(m)], m }));
    void backend.call("taskbar", { monitors: cfg.map((c) => ({ x: c.m.x, y: c.m.y, hide: c.hide, style: c.style })) })
      .then((ok) => ok === failed && setFailed(!ok));
    void backend.call("docks", { monitors: cfg.filter((c) => c.dock !== "off").map((c) => c.m.index) });
  }, [enabled, ready, mons, nonce, JSON.stringify(bars)]);
}
