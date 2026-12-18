/** Keeps Brim's icon layer equal to what is on the Desktop. Pure, so it can be tested in the mock. */
import type { DesktopListing } from "../backend/types";
import { coveredByWidget, folderName, freeTileCell, tileGrid, type DeskData, type Tile, type TileItem } from "./model";

export interface Screen { index: number; width: number; height: number; icons: boolean; widgets: boolean }

const low = (p: string) => p.toLowerCase();
const parent = (p: string) => low(p.slice(0, Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"))));

/** True for anything the Desktop itself provides (those come and go with it). */
export const onDesktop = (path: string, dirs: string[]) => path.startsWith("shell:") || dirs.some((d) => low(d) === parent(path));

export const itemsOf = (t: Tile): TileItem[] => t.items ?? [{ id: t.id, name: t.name, path: t.path!, kind: t.kind, fid: t.fid }];

/**
 * Moves tiles that are off screen, under a widget or under another tile.
 * Returns the same list when none are.
 */
export function arrange(d: DeskData, s: Pick<Screen, "width" | "height" | "widgets">): Tile[] {
  const widgets = s.widgets ? d.widgets : [];
  const { cols, rows } = tileGrid(s.width, s.height);
  const taken = new Set<string>();
  const placed: Tile[] = [];
  const homeless: Tile[] = [];
  for (const t of d.tiles) {
    const cell = `${t.col},${t.row}`;
    if (t.col >= 0 && t.row >= 0 && t.col < cols && t.row < rows && !taken.has(cell) && !coveredByWidget(widgets, t.col, t.row)) {
      taken.add(cell);
      placed.push(t);
    } else homeless.push(t);
  }
  for (const t of homeless) {
    const cell = freeTileCell({ widgets, tiles: placed }, s.width, s.height);
    if (cell) placed.push({ ...t, ...cell });
    else if (placed.length) {
      // no room left: it joins the last folder rather than disappearing
      const last = placed[placed.length - 1];
      const items = [...itemsOf(last), ...itemsOf(t)];
      placed[placed.length - 1] = { id: last.id, name: last.items ? last.name : folderName(items), kind: "group", col: last.col, row: last.row, items };
    } else placed.push({ ...t, col: 0, row: 0 });
  }
  return homeless.length ? placed : d.tiles;
}

/**
 * `desks` holds every saved desk by monitor number (disconnected ones too).
 * Returns only the desks that changed.
 */
export function mirrorDesktop(desks: Record<number, DeskData>, listing: DesktopListing, screens: Screen[], newId: () => string): Record<number, DeskData> {
  const shown = screens.filter((s) => s.icons);
  if (!shown.length) return {};
  const home = shown[0];
  const work: Record<number, DeskData> = {};
  for (const [k, d] of Object.entries(desks)) work[Number(k)] = { ...d, widgets: d.widgets, tiles: [...d.tiles] };
  work[home.index] ??= { widgets: [], tiles: [] };

  // icons switched off (or screen gone): show them on the home screen
  for (const [k, d] of Object.entries(work)) {
    if (shown.some((s) => s.index === Number(k)) || !d.tiles.length) continue;
    work[home.index].tiles.push(...d.tiles.map((t) => ({ ...t, col: -1, row: -1 })));
    d.tiles = [];
  }

  const byPath = new Map(listing.items.map((i) => [low(i.path), i]));
  const byId = new Map(listing.items.filter((i) => i.id).map((i) => [i.id, i]));
  const claimed = new Set<string>();
  // a rename keeps its place: items still found by path are claimed first, then by file id
  const present = new Set<string>();
  for (const d of Object.values(work)) for (const t of d.tiles) for (const i of t.items ?? (t.path ? [t] : [])) present.add(low(i.path!));

  const fix = <T extends { path?: string; name: string; kind: string; fid?: string }>(x: T): T | null => {
    if (!x.path) return x;
    let found = byPath.get(low(x.path));
    if (!found && x.fid) {
      const moved = byId.get(x.fid);
      if (moved && !present.has(low(moved.path))) found = moved;
    }
    if (!found) return onDesktop(x.path, listing.dirs) ? null : x;
    if (claimed.has(low(found.path))) return null;
    claimed.add(low(found.path));
    if (found.path === x.path && found.name === x.name && found.id === x.fid) return x;
    return { ...x, path: found.path, name: found.name, kind: found.kind, fid: found.id };
  };

  for (const d of Object.values(work)) {
    // folders first, so a duplicate loose tile gives way to the folder
    const fixed = new Map<string, Tile | null>();
    for (const t of [...d.tiles].sort((a, b) => Number(!!b.items) - Number(!!a.items))) {
      if (!t.items) {
        fixed.set(t.id, fix(t));
        continue;
      }
      const items = t.items.map(fix).filter((i): i is TileItem => !!i);
      if (items.length === 0) fixed.set(t.id, null);
      // a folder with one item left dissolves
      else if (items.length === 1) fixed.set(t.id, { ...items[0], id: t.id, col: t.col, row: t.row });
      else fixed.set(t.id, items.length === t.items.length && items.every((i, n) => i === t.items![n]) ? t : { ...t, items });
    }
    d.tiles = d.tiles.map((t) => fixed.get(t.id)).filter((t): t is Tile => !!t);
  }

  // whatever has no tile yet
  for (const i of listing.items) {
    if (claimed.has(low(i.path))) continue;
    work[home.index].tiles.push({ id: newId(), name: i.name, path: i.path, kind: i.kind, fid: i.id, col: -1, row: -1 });
  }

  // nothing may sit off screen, under a widget or under another tile
  for (const s of shown) {
    const d = work[s.index];
    if (d) d.tiles = arrange(d, s);
  }

  const changed: Record<number, DeskData> = {};
  for (const [k, d] of Object.entries(work)) {
    if (JSON.stringify(d.tiles) !== JSON.stringify(desks[Number(k)]?.tiles ?? [])) changed[Number(k)] = d;
  }
  return changed;
}
