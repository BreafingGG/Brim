import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Backend, ViewKind } from "./types";

export function tauriBackend(): Backend {
  const win = getCurrentWebviewWindow();
  const [kind, index] = win.label.split("-");
  /** Tauri listeners resolve late; this makes unsubscribe safe either way. */
  const sub = (p: Promise<() => void>) => () => void p.then((f) => f());
  return {
    mock: false,
    view: { kind: kind as ViewKind, monitor: Number(index ?? 0) },
    call: (name, args) => invoke("call", { name, args }),
    on: (event, cb) => sub(listen(event, (e) => cb(e.payload))),
    onDrop: (cb, over) =>
      sub(
        win.onDragDropEvent((e) => {
          const p = e.payload;
          if (p.type === "enter") over?.(true);
          if (p.type === "leave") over?.(false);
          if (p.type === "drop") {
            over?.(false);
            const s = window.devicePixelRatio || 1;
            cb(p.paths, p.position.x / s, p.position.y / s);
          }
        }),
      ),
  };
}
