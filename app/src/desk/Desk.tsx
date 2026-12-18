/** Desktop layer of one monitor: widgets and app-drawn icon tiles. */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { backend, type Monitor, type PathInfo } from "../backend";
import { setThemeOverride, uid, useEffectiveTheme, useRegion, useSettings, useStore, useTopic } from "../shared/lib";
import { addToScreen, mirror, screenOf, syncMirrors, type Screens } from "../shared/screens";
import { FileIcon, Icon, Popover } from "../shared/ui";
import { useMonitors } from "../taskbar/sync";
import {
  CATALOG, EMPTY_DESK, fits, folderName, freeTileCell, gridSize, groupByType, ORIGIN, PITCH, placeTile, SIZES, tidy, TILE_PITCH, TILE_TOP, widgetRect,
  type DeskData, type Size, type Tile, type TileItem, type Widget,
} from "./model";
import { Folder } from "./Folder";
import { arrange, itemsOf, mirrorDesktop, onDesktop } from "./sync";
import { useWallpaper } from "../shared/wallpaper";
import { WIDGETS } from "./widgets";

const open = (target: string) => void backend.call("open", { target });

export function addPaths(d: DeskData, infos: PathInfo[], width: number, height: number): DeskData {
  const out = { ...d, tiles: [...d.tiles] };
  for (const i of infos) {
    if (out.tiles.some((t) => t.path === i.path || t.items?.some((x) => x.path === i.path))) continue;
    const cell = freeTileCell(out, width, height);
    if (!cell) break;
    out.tiles.push({ id: uid(), name: i.name, path: i.path, kind: i.kind, ...cell });
  }
  return out;
}

interface Drag { id: string; kind: "widget" | "tile"; dx: number; dy: number; x: number; y: number; moved: boolean; sx: number; sy: number }

/** Wallpaper crop behind a glass widget (real blur cannot see past the window). */
function useWallCrop(enabled: boolean) {
  const mons = useMonitors();
  const mon = mons[backend.view.monitor];
  const wall = useWallpaper(mon, enabled, true);
  if (!wall || !mon) return null;
  const mw = mon.w / mon.scale;
  const mh = mon.h / mon.scale;
  const k = Math.max(mw / wall.w, mh / wall.h);
  return (left: number, top: number): CSSProperties => ({
    backgroundImage: `url(${wall.url})`,
    backgroundSize: `${wall.w * k}px ${wall.h * k}px`,
    // the blurred layer is 40px larger than the widget on every side
    backgroundPosition: `${(mw - wall.w * k) / 2 - (mon.work_x - mon.x) / mon.scale - left + 40}px ${(mh - wall.h * k) / 2 - (mon.work_y - mon.y) / mon.scale - top + 40}px`,
  });
}

export function Desk() {
  useRegion();
  const index = backend.view.monitor;
  const [settings] = useSettings();
  const [desk, setDesk, ready] = useStore<DeskData>(`desk${index}`, EMPTY_DESK);
  const mons = useMonitors();
  const [screens] = useStore<Screens>("screens", {});
  const screen = mons[index] ? screenOf(screens, mons[index]) : null;
  useEffect(() => setThemeOverride(screen?.theme || null), [screen?.theme]);
  const theme = useEffectiveTheme();
  const [edit, setEdit] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string; kind: "widget" | "tile" } | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const wallpaper = useWallCrop(theme === "liquid");
  const deskRef = useRef(desk);
  deskRef.current = desk;
  const state = useTileState(desk);
  const width = window.innerWidth;
  const height = window.innerHeight;
  const { cols, rows } = gridSize(width, height);
  const icons = settings.desktopIcons && screen?.icons !== false;
  const dirs = useDesktopSync(index, mons, screens, settings.desktopIcons, !!drag);
  // a tile that is on the Desktop stays for as long as the file does
  const mirrored = (t: Tile) => !!t.path && !!dirs && onDesktop(t.path, dirs);

  useEffect(() => {
    const off = backend.on("desk-command", (cmd: string) => {
      if (cmd === "edit") setEdit((e) => !e);
      if (cmd === "tidy") setDesk(tidy(deskRef.current, window.innerWidth, window.innerHeight));
    });
    const drop = backend.onDrop((paths) => {
      void backend.call("path_info", { paths }).then((i) => setDesk(addPaths(deskRef.current, i, window.innerWidth, window.innerHeight)));
    }, setOver);
    return () => {
      off();
      drop();
    };
  }, [index]);

  const start = (e: React.PointerEvent, kind: Drag["kind"], id: string, left: number, top: number) => {
    if (e.button !== 0) return;
    // controls inside a widget keep working; drag from empty space
    if (!edit && kind === "widget" && (e.target as HTMLElement).closest("button,input,textarea,.slider,.scroll,.popover")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id, kind, dx: e.clientX - left, dy: e.clientY - top, x: left, y: top, moved: false, sx: e.clientX, sy: e.clientY });
  };
  const moving = (e: React.PointerEvent) => {
    if (!drag) return;
    const moved = drag.moved || Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6;
    setDrag({ ...drag, x: e.clientX - drag.dx, y: e.clientY - drag.dy, moved });
  };

  const dragged = drag?.kind === "widget" ? desk.widgets.find((w) => w.id === drag.id) : undefined;
  const ghost = drag?.moved && dragged ? { ...dragged, x: Math.round((drag.x - ORIGIN) / PITCH), y: Math.round((drag.y - ORIGIN) / PITCH) } : null;
  const ghostOk = ghost ? fits(desk.widgets, ghost, cols, rows) : false;

  /** The tile a dragged tile would go into, when held over its middle. */
  const overTile = () => {
    if (!drag?.moved || drag.kind !== "tile") return null;
    const col = Math.round((drag.x - ORIGIN) / TILE_PITCH);
    const row = Math.round((drag.y - TILE_TOP) / TILE_PITCH);
    const source = desk.tiles.find((t) => t.id === drag.id);
    const target = desk.tiles.find((t) => t.id !== drag.id && t.col === col && t.row === row);
    const centred = Math.hypot(drag.x - ORIGIN - col * TILE_PITCH, drag.y - TILE_TOP - row * TILE_PITCH) < 30;
    // real folders and the Recycle Bin stay as they are
    const solid = (t?: Tile) => !t || (!t.items && (t.kind === "folder" || t.kind === "recycle"));
    return target && centred && !solid(target) && source?.kind !== "recycle" ? target : null;
  };
  const target = overTile();

  const drop = () => {
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) return;
    if (drag.kind === "widget") {
      if (ghost && ghostOk) setDesk({ ...desk, widgets: desk.widgets.map((w) => (w.id === ghost.id ? ghost : w)) });
      return;
    }
    const tile = desk.tiles.find((t) => t.id === drag.id)!;
    const col = Math.max(0, Math.round((drag.x - ORIGIN) / TILE_PITCH));
    const row = Math.max(0, Math.round((drag.y - TILE_TOP) / TILE_PITCH));
    let tiles = desk.tiles;
    if (target) {
      // drop on a tile: make or extend a folder
      const items = [...itemsOf(target), ...itemsOf(tile)];
      const group: Tile = { id: target.id, name: target.items ? target.name : folderName(items), kind: "group", col: target.col, row: target.row, items };
      tiles = tiles.filter((t) => t.id !== tile.id && t.id !== target.id).concat(group);
    } else {
      // make room along the row; refused on a widget or when there is no space
      const placed = placeTile(desk, tile.id, col, row, width, height);
      if (!placed) return;
      tiles = placed;
    }
    setDesk({ ...desk, tiles });
  };

  const change = (id: string, patch: Partial<Widget>) => setDesk((d) => ({ ...d, widgets: d.widgets.map((w) => (w.id === id ? { ...w, ...patch } : w)) }));
  const remove = (kind: "widget" | "tile", id: string) => setDesk({ ...desk, widgets: desk.widgets.filter((w) => kind !== "widget" || w.id !== id), tiles: desk.tiles.filter((t) => kind !== "tile" || t.id !== id) });
  const resize = (w: Widget) => {
    const sizes = CATALOG[w.type].sizes;
    for (let i = 1; i < sizes.length; i++) {
      const c = { ...w, size: sizes[(sizes.indexOf(w.size) + i) % sizes.length] };
      if (fits(desk.widgets, c, cols, rows)) return change(w.id, { size: c.size });
    }
  };

  // keyed on folder or not, so one that dissolves closes itself
  const openFolder = icons ? desk.tiles.find((t) => `${t.id}:${!!t.items}` === folder) : undefined;
  useEffect(() => {
    if (folder && !openFolder) setFolder(null);
  }, [folder, openFolder]);
  // a widget added or resized onto tiles moves them out from under it
  useEffect(() => {
    if (!ready || !icons || drag) return;
    const tiles = arrange(desk, { width, height, widgets: screen?.widgets !== false });
    if (tiles !== desk.tiles) setDesk({ ...desk, tiles });
  }, [ready, icons, desk.widgets, screen?.widgets]);
  const full = edit || !!drag?.moved;

  /** Takes an item out of a folder, to the cell it was dropped on if that is free. */
  const takeOut = (groupId: string, item: TileItem, at: { x: number; y: number }) => {
    const next = { ...desk, tiles: desk.tiles.map((t) => ({ ...t })) };
    const g = next.tiles.find((t) => t.id === groupId)!;
    g.items = g.items!.filter((i) => i.id !== item.id);
    const col = Math.round((at.x - TILE_PITCH / 2 - ORIGIN) / TILE_PITCH);
    const row = Math.round((at.y - TILE_PITCH / 2 - TILE_TOP) / TILE_PITCH);
    const free = col >= 0 && row >= 0 && !next.tiles.some((t) => t.col === col && t.row === row);
    const placed = free ? placeTile({ ...next, tiles: [...next.tiles, { ...item, col: 0, row: 0 }] }, item.id, col, row, width, height) : null;
    const cell = placed?.find((t) => t.id === item.id) ?? freeTileCell(next, width, height);
    if (!cell) return;
    next.tiles.push({ ...item, col: cell.col, row: cell.row });
    setFolder(null);
    if (g.items.length === 1) {
      const only = g.items[0];
      Object.assign(g, { ...only, id: g.id, items: undefined });
    }
    setDesk(next);
  };

  const ungroup = (id: string) => {
    const g = desk.tiles.find((t) => t.id === id)!;
    const next = { ...desk, tiles: desk.tiles.filter((t) => t.id !== id) };
    for (const i of g.items!) {
      const cell = freeTileCell(next, width, height);
      if (!cell) return;
      next.tiles.push({ ...i, ...cell });
    }
    setDesk(next);
  };
  const menuTile = menu?.kind === "tile" ? desk.tiles.find((t) => t.id === menu.id) : undefined;

  return (
    <div className={`deskroot ${edit ? "edit" : ""} ${over ? "over" : ""} ${openFolder ? "foldering" : ""}`} data-shape={full ? "full" : undefined}
      onPointerMove={moving} onPointerUp={drop} onContextMenu={(e) => e.preventDefault()}>
      {(screen?.widgets === false ? [] : desk.widgets).map((w) => {
        const C = WIDGETS[w.type];
        if (!C) return null;
        const r = widgetRect(w);
        const d = drag?.moved && drag.id === w.id ? drag : null;
        const radius = w.size === "tile" ? 16 : 20;
        return (
          <div key={w.id} className={`brim-widget widget w-${w.type} s-${w.size} ${d ? "lift" : ""}`}
            style={{ ...r, ...(d && { left: d.x, top: d.y }) }} data-shape="" data-r={radius} data-pad={edit ? 10 : 0}
            onPointerDown={(e) => start(e, "widget", w.id, r.left, r.top)}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: w.id, kind: "widget" }); }}>
            {wallpaper && <div className="wallclip"><div style={wallpaper(d?.x ?? r.left, d?.y ?? r.top)} /></div>}
            <div className="wbody"><C size={w.size} data={w.data} setData={(data) => {
              change(w.id, { data });
              if (w.link) void syncMirrors(mons, index, w.link, data);
            }} /></div>
            {edit && <>
              <button className="remove" title="Remove widget" onClick={() => remove("widget", w.id)}><Icon name="close" size={12} /></button>
              {CATALOG[w.type].sizes.length > 1 && <button className="resize" title="Resize" onClick={() => resize(w)}><Icon name="external" size={12} /></button>}
            </>}
          </div>
        );
      })}
      {ghost && <div className={`ghost ${ghostOk ? "" : "bad"}`} style={widgetRect(ghost)} />}

      {(icons ? desk.tiles : []).map((t) => {
        const left = ORIGIN + t.col * TILE_PITCH;
        const top = TILE_TOP + t.row * TILE_PITCH;
        const d = drag?.moved && drag.id === t.id ? drag : null;
        return (
          <div key={t.id} className={`tile ${d ? "lift" : ""} ${target?.id === t.id ? "droptarget" : ""}`} style={{ left: d?.x ?? left, top: d?.y ?? top }} title={t.name}
            data-shape="" data-r="18" data-pad={2}
            onPointerDown={(e) => { setMenu(null); start(e, "tile", t.id, left, top); }}
            data-missing={state.missing.has(t.path ?? "") || undefined}
            onClick={() => (t.items || t.kind === "folder") && !drag?.moved && setFolder(`${t.id}:${!!t.items}`)}
            onDoubleClick={() => t.path && t.kind !== "folder" && open(t.path)}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: t.id, kind: "tile" }); }}>
            <div className="face">
              {wallpaper && <div className="wallclip"><div style={wallpaper(d?.x ?? left, d?.y ?? top)} /></div>}
              {t.items ? <div className="mini">{t.items.slice(0, 9).map((i) => <FileIcon key={i.id} path={i.path} kind={i.kind} size={14} />)}</div> : <FileIcon path={t.kind === "recycle" ? null : t.path} kind={t.kind === "recycle" && state.binEmpty ? "recycle-empty" : t.kind} size={44} />}
              {state.missing.has(t.path ?? "") && <span className="broken" title="File not found">!</span>}
              {edit && (t.items || !mirrored(t)) && <button className="remove" title={t.items ? "Ungroup folder" : "Remove from Brim (file stays)"} onPointerDown={(e) => e.stopPropagation()} onClick={() => (t.items ? ungroup(t.id) : remove("tile", t.id))}><Icon name="close" size={12} /></button>}
            </div>
            {settings.tileLabels && <span className="label">{t.name}</span>}
          </div>
        );
      })}

      {openFolder && <Folder key={openFolder.id} tile={openFolder} onClose={() => setFolder(null)}
        from={{ x: ORIGIN + openFolder.col * TILE_PITCH + 38, y: TILE_TOP + openFolder.row * TILE_PITCH + 38 }}
        backdrop={wallpaper?.(0, 0)}
        onChange={(patch) => setDesk((d) => ({ ...d, tiles: d.tiles.map((t) => (t.id === openFolder.id ? { ...t, ...patch } : t)) }))}
        onUngroup={(item, at) => takeOut(openFolder.id, item, at)} />}

      {menu && (
        <Popover className="menu" onClose={() => setMenu(null)}>
          <div style={{ display: "contents" }} onClick={() => setMenu(null)}>
            {menu.kind === "tile" && desk.tiles.find((t) => t.id === menu.id)?.path && <>
              <button onClick={() => open(desk.tiles.find((t) => t.id === menu.id)!.path!)}>Open</button>
              {!desk.tiles.find((t) => t.id === menu.id)!.path!.startsWith("shell:") && <button onClick={() => void backend.call("reveal", { path: desk.tiles.find((t) => t.id === menu.id)!.path! })}>Show in Explorer</button>}
            </>}
            {menu.kind === "widget" && mons.length > 1 && <>
              <span className="cap t3">Show on…</span>
              {mons.map((m) => (
                <button key={m.index} onClick={() => {
                  const w = desk.widgets.find((x) => x.id === menu.id)!;
                  if (m.index === index) return;
                  void addToScreen(m, { ...w, link: undefined }).then((ok) => ok && remove("widget", w.id));
                }}>Monitor {m.index + 1}{m.index === index ? " (here)" : ""}</button>
              ))}
              <button onClick={() => {
                const w = desk.widgets.find((x) => x.id === menu.id)!;
                void mirror(mons, index, w).then((linked) => change(w.id, { link: linked.link }));
              }}>All screens</button>
            </>}
            {menu.kind === "widget" && <button onClick={() => remove("widget", menu.id)}>Remove widget</button>}
            {menuTile?.items && <button onClick={() => ungroup(menuTile.id)}>Ungroup folder</button>}
            {menuTile && !menuTile.items && !mirrored(menuTile) && <button onClick={() => remove("tile", menuTile.id)}>Remove from Brim (file stays)</button>}
            {icons && <button onClick={() => setDesk(groupByType(desk, width, height, uid))}>Group icons by type</button>}
            <button onClick={() => setEdit(!edit)}>{edit ? "Done editing" : "Edit widgets"}</button>
            <button onClick={() => setDesk(tidy(desk, width, height))}>Tidy all icons</button>
            <button onClick={() => void backend.call("settings", { page: "widgets" })}>Add widget…</button>
          </div>
        </Popover>
      )}
      {menu && <style>{`.popover.menu{left:${Math.min(menu.x, width - 240)}px;top:${Math.min(menu.y, height - 220)}px}`}</style>}

      {edit && (
        <div className="edittools">
          <span className="t2">Drag to move · drop files to add icons</span>
          <button className="chip" onClick={() => void backend.call("settings", { page: "widgets" })}>Add widget</button>
          <button className="chip" onClick={() => setDesk(tidy(desk, width, height))}>Tidy icons</button>
          {icons && <button className="chip" onClick={() => setDesk(groupByType(desk, width, height, uid))}>Group by type</button>}
          <button className="chip on" onClick={() => setEdit(false)}>Done</button>
        </div>
      )}
      {ready && icons && dirs && !settings.iconsNoticeSeen && desk.tiles.length > 0 && <Notice />}
    </div>
  );
}

/**
 * The first monitor with icons keeps every screen's tiles equal to the Desktop.
 * Returns the Desktop folders once there is a listing.
 */
function useDesktopSync(index: number, mons: Monitor[], screens: Screens, enabled: boolean, busy: boolean) {
  const listing = useTopic("desktop");
  const latest = useRef({ mons, screens, enabled, busy });
  latest.current = { mons, screens, enabled, busy };
  const running = useRef<boolean | "stale">(false);
  const synced = useRef(false);
  const [again, setAgain] = useState(0);
  // The backend only sends a listing when it changes, so keep saying "still showing
  // them"; if this window dies the beat stops and Explorer's icons come back.
  useEffect(() => {
    const beat = setInterval(() => synced.current && latest.current.enabled && void backend.call("desktop_synced", {}), 5000);
    return () => clearInterval(beat);
  }, []);
  useEffect(() => {
    const { mons, screens, enabled, busy } = latest.current;
    const home = mons.find((m) => screenOf(screens, m).icons);
    if (!listing || !enabled || home?.index !== index) {
      synced.current = false;
      return;
    }
    if (busy) return;
    // a listing that arrives during a pass gets its own pass afterwards
    if (running.current) {
      running.current = "stale";
      return;
    }
    running.current = true;
    void (async () => {
      const desks: Record<number, DeskData> = {};
      for (let i = 0; i < Math.max(4, mons.length); i++) {
        const d = (await backend.call("store_get", { key: `desk${i}` })) as DeskData | null;
        if (d) desks[i] = d;
      }
      const list = mons.map((m) => {
        const cfg = screenOf(screens, m);
        return { index: m.index, width: m.work_w / m.scale, height: m.work_h / m.scale, icons: cfg.icons, widgets: cfg.widgets };
      });
      for (const [i, d] of Object.entries(mirrorDesktop(desks, listing, list, uid))) await backend.call("store_set", { key: `desk${i}`, value: d });
      await backend.call("desktop_synced", {});
      synced.current = true;
    })().finally(() => {
      const stale = running.current === "stale";
      running.current = false;
      if (stale) setAgain((n) => n + 1);
    });
  }, [listing, enabled, busy, screens, mons.length, again]);
  return listing?.dirs ?? null;
}

/** Which tile targets are gone, and whether the Recycle Bin is empty. */
function useTileState(desk: DeskData) {
  const [state, set] = useState({ missing: new Set<string>(), binEmpty: false });
  const paths = [...desk.tiles.map((t) => t.path), ...desk.widgets.map((w) => w.data?.path as string | undefined)].filter((p): p is string => !!p);
  const key = paths.join("|");
  useEffect(() => {
    const check = async () => {
      const info = paths.length ? await backend.call("path_info", { paths }) : [];
      const count = desk.tiles.some((t) => t.kind === "recycle") ? await backend.call("recycle_count", {}) : null;
      set({ missing: new Set(info.filter((i) => !i.exists).map((i) => i.path)), binEmpty: count === 0 });
    };
    void check();
    const t = setInterval(check, 10_000);
    return () => clearInterval(t);
  }, [key]);
  return state;
}

function Notice() {
  const [, save] = useStore<Record<string, unknown>>("settings", {});
  return (
    <div className="hint brim-widget" data-shape="" data-r="20">
      <span>Brim now shows your desktop icons. Windows' own icons are hidden while Brim runs; your files are not moved.</span>
      <button className="chip on" onClick={() => save((v) => ({ ...v, iconsNoticeSeen: true }))}>OK</button>
      <button className="chip" onClick={() => save((v) => ({ ...v, iconsNoticeSeen: true, desktopIcons: false }))}>Use Windows icons</button>
    </div>
  );
}
