/** Widget catalogue and grid geometry (CSS px inside the work area). */
export const ORIGIN = 24;
/** Tiles start lower than widgets so the top row clears the idle notch. */
export const TILE_TOP = 44;
export const CELL = 68;
export const GAP = 12;
export const PITCH = CELL + GAP;
export const TILE = 76;
export const TILE_PITCH = 92;

export const SIZES = { tile: [1, 1], S: [2, 2], M: [4, 2], L: [4, 4], bar: [12, 2] } as const;
export type Size = keyof typeof SIZES;

export interface Widget { id: string; type: string; size: Size; x: number; y: number; data?: any; link?: string }
export interface TileItem { id: string; name: string; path: string; kind: string; fid?: string }
export interface Tile { id: string; name: string; path?: string; kind: string; col: number; row: number; items?: TileItem[]; fid?: string }
export interface DeskData { widgets: Widget[]; tiles: Tile[]; seeded?: boolean }
export const EMPTY_DESK: DeskData = { widgets: [], tiles: [] };

export const CATALOG: Record<string, { label: string; category: string; sizes: Size[] }> = {
  music: { label: "Music", category: "Media", sizes: ["M", "S", "bar"] },
  art: { label: "Music art", category: "Media", sizes: ["S", "L"] },
  mixer: { label: "Volume mixer", category: "Media", sizes: ["L", "M"] },
  digital: { label: "Digital clock", category: "Time", sizes: ["M", "L"] },
  analog: { label: "Analog clock", category: "Time", sizes: ["S", "L"] },
  world: { label: "World clock", category: "Time", sizes: ["M", "L"] },
  timer: { label: "Timer", category: "Time", sizes: ["S"] },
  date: { label: "Date", category: "Time", sizes: ["S"] },
  calendar: { label: "Calendar", category: "Productivity", sizes: ["L", "S"] },
  schedule: { label: "Schedule", category: "Productivity", sizes: ["L", "M"] },
  habits: { label: "Habits", category: "Productivity", sizes: ["L"] },
  note: { label: "Sticky note", category: "Productivity", sizes: ["S", "M"] },
  rings: { label: "System rings", category: "System", sizes: ["M"] },
  weather: { label: "Weather", category: "Sky", sizes: ["S", "M"] },
  sky: { label: "Sky", category: "Sky", sizes: ["S"] },
  moon: { label: "Moon phase", category: "Sky", sizes: ["S"] },
  launch: { label: "Quick launch", category: "Launch", sizes: ["tile"] },
};

export const widgetRect = (w: Pick<Widget, "x" | "y" | "size">) => ({
  left: ORIGIN + w.x * PITCH,
  top: ORIGIN + w.y * PITCH,
  width: SIZES[w.size][0] * PITCH - GAP,
  height: SIZES[w.size][1] * PITCH - GAP,
});

export const gridSize = (width: number, height: number) => ({
  cols: Math.floor((width - ORIGIN * 2 + GAP) / PITCH),
  rows: Math.floor((height - ORIGIN * 2 + GAP) / PITCH),
});

export function fits(list: Widget[], w: Widget, cols: number, rows: number) {
  const [a, b] = SIZES[w.size];
  if (w.x < 0 || w.y < 0 || w.x + a > cols || w.y + b > rows) return false;
  return !list.some((o) => {
    const [c, d] = SIZES[o.size];
    return o.id !== w.id && w.x < o.x + c && o.x < w.x + a && w.y < o.y + d && o.y < w.y + b;
  });
}

export function firstFree(list: Widget[], w: Widget, cols: number, rows: number): Widget | null {
  for (let x = 0; x < cols; x++)
    for (let y = 0; y < rows; y++) {
      const c = { ...w, x, y };
      if (fits(list, c, cols, rows)) return c;
    }
  return null;
}

/** Where a new widget goes: clear of the tiles if there is such a place, else wherever it fits. */
export function placeWidget(d: DeskData, w: Widget, cols: number, rows: number): Widget | null {
  for (let x = 0; x < cols; x++)
    for (let y = 0; y < rows; y++) {
      const c = { ...w, x, y };
      if (fits(d.widgets, c, cols, rows) && !d.tiles.some((t) => coveredByWidget([c], t.col, t.row))) return c;
    }
  return firstFree(d.widgets, w, cols, rows);
}

export const tileGrid = (width: number, height: number) => ({
  cols: Math.max(1, Math.floor((width - ORIGIN * 2 - TILE) / TILE_PITCH) + 1),
  rows: Math.max(1, Math.floor((height - TILE_TOP - ORIGIN - TILE) / TILE_PITCH) + 1),
});

export function coveredByWidget(widgets: Widget[], col: number, row: number) {
  const x = ORIGIN + col * TILE_PITCH;
  const y = TILE_TOP + row * TILE_PITCH;
  return widgets.map(widgetRect).some((b) => x < b.left + b.width && b.left < x + TILE && y < b.top + b.height && b.top < y + TILE);
}

/** First cell free of widgets and tiles, or null when the screen is full. */
export function freeTileCell(d: DeskData, width: number, height: number): { col: number; row: number } | null {
  const { cols, rows } = tileGrid(width, height);
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      if (!d.tiles.some((t) => t.col === col && t.row === row) && !coveredByWidget(d.widgets, col, row)) return { col, row };
    }
  return null;
}

/**
 * Puts a tile in a cell and pushes the tiles in the way along the row, wrapping
 * to the next row and stepping over widgets. Null means the drop is refused.
 */
export function placeTile(d: DeskData, id: string, col: number, row: number, width: number, height: number): Tile[] | null {
  const { cols, rows } = tileGrid(width, height);
  const moved = d.tiles.find((t) => t.id === id);
  if (!moved || col < 0 || row < 0 || col >= cols || row >= rows || coveredByWidget(d.widgets, col, row)) return null;
  const at = new Map(d.tiles.filter((t) => t.id !== id).map((t) => [t.row * cols + t.col, t]));
  const out = new Map(d.tiles.map((t) => [t.id, t]));
  let carry: Tile | undefined = moved;
  for (let i = row * cols + col; carry && i < cols * rows; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    if (coveredByWidget(d.widgets, c, r)) continue;
    const next: Tile | undefined = at.get(i);
    out.set(carry.id, { ...carry, col: c, row: r });
    carry = next;
  }
  return carry ? null : [...out.values()];
}

/** Groups, then folders, apps, files; by name; row by row from the top left. */
export function tidy(d: DeskData, width: number, height: number): DeskData {
  const rank = (t: Tile) => (t.items ? 0 : t.kind === "folder" ? 1 : t.kind === "app" || t.kind === "link" ? 2 : 3);
  const sorted = [...d.tiles].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const out: DeskData = { ...d, tiles: [] };
  for (const t of sorted) out.tiles.push({ ...t, ...(freeTileCell(out, width, height) ?? { col: t.col, row: t.row }) });
  return out;
}

const CATEGORY: Record<string, string> = { app: "Apps", link: "Apps", folder: "Folders", document: "Documents", image: "Media", video: "Media", music: "Media", archive: "Archives" };
/** .url shortcuts are what game launchers put on the desktop. */
export const category = (i: { kind: string; path: string }) => (/\.url$/i.test(i.path) ? "Games & links" : CATEGORY[i.kind]);

export function folderName(items: { kind: string; path: string }[]) {
  const names = new Set(items.map(category));
  return names.size === 1 ? ([...names][0] ?? "Folder") : "Folder";
}

/** Puts the loose tiles of each type into a folder of that name. */
export function groupByType(d: DeskData, width: number, height: number, newId: () => string): DeskData {
  const loose = new Map<string, Tile[]>();
  for (const t of d.tiles) {
    const c = !t.items && t.path ? category({ kind: t.kind, path: t.path }) : undefined;
    if (c) loose.set(c, [...(loose.get(c) ?? []), t]);
  }
  let tiles = d.tiles;
  for (const [name, list] of loose) {
    const existing = tiles.find((t) => t.items && t.name === name);
    if (list.length < 2 && !existing) continue;
    const items = list.map((t) => ({ id: t.id, name: t.name, path: t.path!, kind: t.kind, fid: t.fid }));
    const gone = new Set(list.map((t) => t.id));
    tiles = tiles.filter((t) => !gone.has(t.id));
    tiles = existing
      ? tiles.map((t) => (t === existing ? { ...t, items: [...t.items!, ...items] } : t))
      : tiles.concat({ id: newId(), name, kind: "group", col: list[0].col, row: list[0].row, items });
  }
  return tidy({ ...d, tiles }, width, height);
}
