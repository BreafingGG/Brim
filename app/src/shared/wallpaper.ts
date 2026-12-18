/** A monitor's wallpaper, for the glass theme. */
import { useEffect, useState } from "react";
import { backend, type Monitor } from "../backend";

export interface Wall { url: string; w: number; h: number }

/**
 * `soft` returns a small, already blurred copy: drawing it costs nothing, so it
 * can sit inside a shape that is animating (a CSS blur would be redone each frame).
 */
export function useWallpaper(mon: Monitor | undefined, enabled: boolean, soft = false): Wall | null {
  const [wall, setWall] = useState<Wall | null>(null);
  useEffect(() => {
    if (!mon || !enabled) return setWall(null);
    let last = "";
    const load = () => void backend.call("wallpaper", { x: mon.x, y: mon.y }).then((r) => {
      if (!r || r.image === last) return;
      last = r.image;
      const img = new Image();
      img.onload = () => {
        const size = { w: img.naturalWidth, h: img.naturalHeight };
        if (!soft) return setWall({ url: r.image, ...size });
        const small = document.createElement("canvas");
        small.width = 320;
        small.height = Math.max(1, Math.round((320 * size.h) / size.w));
        const g = small.getContext("2d")!;
        // 40px on screen, in the small picture's pixels
        const blur = Math.max(2, (40 * 320) / (mon.w / mon.scale));
        g.filter = `blur(${blur}px) saturate(1.6)`;
        // drawn past the edges so the blur has no dark rim
        g.drawImage(img, -blur * 2, -blur * 2, small.width + blur * 4, small.height + blur * 4);
        setWall({ url: small.toDataURL("image/jpeg", 0.85), ...size });
      };
      img.src = r.image;
    });
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [mon, enabled, soft]);
  return wall;
}
