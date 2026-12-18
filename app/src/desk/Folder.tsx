/** An open app folder: zooms out of its tile over a dimmed, blurred desktop. */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { backend, type PathInfo } from "../backend";
import { FileIcon, Icon, releaseKeyboard, takeKeyboard, TextInput } from "../shared/ui";
import type { Tile, TileItem } from "./model";

const open = (target: string) => void backend.call("open", { target });

export function Folder({ tile, from, backdrop, onClose, onChange, onUngroup }: {
  tile: Tile;
  /** centre of the tile it opens from */
  from: { x: number; y: number };
  backdrop?: CSSProperties;
  onClose: () => void;
  onChange: (p: Partial<Tile>) => void;
  onUngroup: (item: TileItem, at: { x: number; y: number }) => void;
}) {
  const [listed, setListed] = useState<PathInfo[] | null>(null);
  const [drag, setDrag] = useState<{ item: TileItem; sx: number; sy: number; x: number; y: number; moved: boolean } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  // holding a dragged item at the top or bottom edge scrolls the folder
  useEffect(() => {
    if (!drag?.moved) return;
    const timer = setInterval(() => {
      const g = grid.current!;
      const r = g.getBoundingClientRect();
      const { x, y } = pointer.current;
      if (x < r.left || x > r.right) return;
      if (y < r.top + 32 && y > r.top - 40) g.scrollTop -= 8;
      if (y > r.bottom - 32 && y < r.bottom + 24) g.scrollTop += 8;
    }, 16);
    return () => clearInterval(timer);
  }, [drag?.moved]);
  const own = !!tile.items;
  useEffect(() => {
    if (!tile.items && tile.path) void backend.call("list_dir", { path: tile.path }).then(setListed);
  }, [tile.id]);
  // Esc only reaches a window that has the keyboard
  useEffect(() => {
    void takeKeyboard();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      releaseKeyboard();
    };
  }, []);
  const items: TileItem[] = tile.items ?? (listed ?? []).map((i) => ({ id: i.path, name: i.name, path: i.path, kind: i.kind }));

  const up = (e: React.PointerEvent) => {
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) return open(drag.item.path);
    if (!own) return;
    const r = panel.current!.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return onUngroup(drag.item, { x: e.clientX, y: e.clientY });
    const over = document.elementsFromPoint(e.clientX, e.clientY).find((el) => (el as HTMLElement).dataset?.i != null) as HTMLElement | undefined;
    if (!over) return;
    const next = items.filter((i) => i.id !== drag.item.id);
    next.splice(Number(over.dataset.i), 0, drag.item);
    onChange({ items: next });
  };

  return (
    <div className="folderscrim" data-shape="full"
      onPointerDown={(e) => {
        e.stopPropagation();
        if ((e.target as Element).closest(".menu")) return;
        if (menu) return setMenu(null);
        if (!panel.current!.contains(e.target as Node)) onClose();
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        pointer.current = { x: e.clientX, y: e.clientY };
        if (drag) setDrag({ ...drag, x: e.clientX, y: e.clientY, moved: drag.moved || Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6 });
      }}
      onPointerUp={(e) => { e.stopPropagation(); up(e); }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {backdrop && <div className="scrimwall" style={backdrop} />}
      <div ref={panel} className="brim-widget folderpanel"
        style={{ "--fx": `${from.x - window.innerWidth / 2}px`, "--fy": `${from.y - window.innerHeight / 2}px` } as CSSProperties}>
        <div className="row-h">
          {own ? <TextInput className="grow foldername" value={tile.name} onChange={(name) => onChange({ name })} placeholder="Folder name" /> : <b className="grow ell">{tile.name}</b>}
          {tile.path && <button className="chip" onClick={() => open(tile.path!)}>Open in Explorer</button>}
          <button className="iconbtn" title="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div ref={grid} className="foldergrid">
          {items.map((i, n) => (
            <button key={i.id} data-i={n} className={`fitem ${drag?.moved && drag.item.id === i.id ? "moving" : ""}`} title={i.name}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                // the release must arrive even over another monitor
                e.currentTarget.setPointerCapture(e.pointerId);
                pointer.current = { x: e.clientX, y: e.clientY };
                setDrag({ item: i, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, moved: false });
              }}
              onKeyDown={(e) => e.key === "Enter" && open(i.path)}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, path: i.path }); }}>
              <FileIcon path={i.path} kind={i.kind} size={44} /><span>{i.name}</span>
            </button>
          ))}
        </div>
        {!own && listed?.length === 0 && <div className="t2">Empty folder</div>}
        {own && <div className="t3 cap">Drag to reorder. Drag outside to take it out.</div>}
      </div>
      {menu && (
        <div className="popover menu" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 100) }} onClick={() => setMenu(null)}>
          <button onClick={() => open(menu.path)}>Open</button>
          {!menu.path.startsWith("shell:") && <button onClick={() => void backend.call("reveal", { path: menu.path })}>Show in Explorer</button>}
        </div>
      )}
      {drag?.moved && <div className="fghost" style={{ left: drag.x, top: drag.y }}><FileIcon path={drag.item.path} kind={drag.item.kind} size={44} /></div>}
    </div>
  );
}
