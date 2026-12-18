/** The notification-area icons, above the dock's ^ button. */
import { useEffect, useRef, useState } from "react";
import { backend, type TrayIcon } from "../backend";

export function TrayPopup({ x, onClose }: { x: number; onClose: () => void }) {
  const [icons, set] = useState<TrayIcon[] | null | undefined>(undefined);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const leaving = useRef(0);
  useEffect(() => {
    const load = () => void backend.call("tray_icons", {}).then(set, () => set(null));
    load();
    const t = setInterval(load, 1500);
    // with the keyboard, the app that is clicked next may take over, and this closes
    void backend.call("input_focus", { on: true });
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const down = (e: PointerEvent) => {
      const el = e.target as Element;
      if (!ref.current?.contains(el) && !el.closest?.("[data-popover-toggle]")) onClose();
    };
    // taking the keyboard just now can blur the page for a moment: not a reason to close
    const opened = Date.now();
    const blur = () => setTimeout(() => !document.hasFocus() && Date.now() - opened > 600 && onClose(), 150);
    window.addEventListener("blur", blur);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => {
      clearInterval(t);
      clearTimeout(leaving.current);
      window.removeEventListener("blur", blur);
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down);
      void backend.call("input_focus", { on: false });
    };
  }, [onClose]);
  const send = (i: TrayIcon, action: "left" | "right" | "double") => {
    setError("");
    void backend.call("tray_click", { hwnd: i.hwnd, uid: i.uid, action }).catch((e) => setError(String(e)));
  };
  const columns = Math.min(5, Math.max(1, icons?.length ?? 1));
  const width = icons?.length ? columns * 42 + 18 : 240;
  return (
    <div ref={ref} className="island traypop" data-shape="" data-r="18"
      style={{ width, left: Math.max(8, Math.min(x - width / 2, window.innerWidth - width - 8)) }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerEnter={() => clearTimeout(leaving.current)}
      onPointerLeave={() => (leaving.current = window.setTimeout(onClose, 6000))}>
      {icons?.map((i) => (
        <button key={`${i.hwnd}:${i.uid}`} className="dockbtn" title={i.title}
          onClick={() => send(i, "left")} onDoubleClick={() => send(i, "double")} onContextMenu={() => send(i, "right")}>
          {i.icon ? <img src={i.icon} width={20} height={20} alt="" draggable={false} /> : <b>{i.title.slice(0, 1)}</b>}
        </button>
      ))}
      {icons === null && <span className="t2">Tray icons are unavailable with this Windows taskbar.</span>}
      {icons?.length === 0 && <span className="t2">No tray icons.</span>}
      {error && <span className="t2">{error}</span>}
    </div>
  );
}
