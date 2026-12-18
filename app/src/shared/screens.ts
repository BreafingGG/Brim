/** What each monitor shows (DESIGN 9). Keyed by monitor origin, like the taskbar choice. */
import { backend, type Monitor } from "../backend";
import type { DeskData, Widget } from "../desk/model";
import { EMPTY_DESK, placeWidget, gridSize } from "../desk/model";
import type { Theme } from "./lib";
import { uid } from "./lib";

export interface ScreenCfg { notch?: boolean; widgets?: boolean; icons?: boolean; theme?: Theme | "" }
export type Screens = Record<string, ScreenCfg>;

export const screenKey = (m: Monitor) => `${m.x},${m.y}`;

/** Defaults: a notch everywhere, widgets on the primary screen, icons follow widgets. */
export function screenOf(screens: Screens, m: Monitor) {
  const s = screens[screenKey(m)] ?? {};
  const widgets = s.widgets ?? m.primary;
  return { notch: s.notch ?? true, widgets, icons: s.icons ?? widgets, theme: s.theme ?? ("" as const) };
}

const deskSize = (m: Monitor) => gridSize(m.work_w / m.scale, m.work_h / m.scale);

async function readDesk(index: number): Promise<DeskData> {
  return ((await backend.call("store_get", { key: `desk${index}` })) as DeskData | null) ?? EMPTY_DESK;
}
const writeDesk = (index: number, d: DeskData) => backend.call("store_set", { key: `desk${index}`, value: d });

/** Adds a widget to another screen at its first free cell. False when it is full. */
export async function addToScreen(m: Monitor, w: Widget) {
  const d = await readDesk(m.index);
  const { cols, rows } = deskSize(m);
  const placed = placeWidget(d, { ...w, x: 0, y: 0 }, cols, rows);
  if (!placed) return false;
  await writeDesk(m.index, { ...d, seeded: true, widgets: [...d.widgets, placed] });
  const screens = ((await backend.call("store_get", { key: "screens" })) as Screens | null) ?? {};
  if (!screenOf(screens, m).widgets) await backend.call("store_set", { key: "screens", value: { ...screens, [screenKey(m)]: { ...screens[screenKey(m)], widgets: true } } });
  return true;
}

/** Copies a widget to every screen; the copies share their content. */
export async function mirror(mons: Monitor[], from: number, w: Widget): Promise<Widget> {
  const linked = { ...w, link: w.link ?? uid() };
  for (const m of mons) {
    if (m.index === from) continue;
    const d = await readDesk(m.index);
    if (!d.widgets.some((x) => x.link === linked.link)) await addToScreen(m, { ...linked, id: uid() });
  }
  return linked;
}

/** Pushes shared content (note text and the like) to the other copies. */
export async function syncMirrors(mons: Monitor[], from: number, link: string, data: unknown) {
  for (const m of mons) {
    if (m.index === from) continue;
    const d = await readDesk(m.index);
    if (d.widgets.some((x) => x.link === link)) await writeDesk(m.index, { ...d, widgets: d.widgets.map((x) => (x.link === link ? { ...x, data } : x)) });
  }
}

/** Adding something to a screen turns that layer on there, so it is not added out of sight. */
export async function showOn(m: Monitor, key: "widgets" | "icons") {
  const screens = ((await backend.call("store_get", { key: "screens" })) as Screens | null) ?? {};
  if (!screenOf(screens, m)[key]) await backend.call("store_set", { key: "screens", value: { ...screens, [screenKey(m)]: { ...screens[screenKey(m)], [key]: true } } });
}
