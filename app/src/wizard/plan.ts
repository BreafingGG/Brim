/** Turns the wizard's choices into desk layouts. Pure, so it can be tested in the mock. */
import { EMPTY_DESK, firstFree, type DeskData, type Size, type TileItem, type Widget } from "../desk/model";

export const RECOMMENDED: Record<string, Size> = { digital: "M", calendar: "L", weather: "S", music: "M", rings: "M", note: "S", launch: "tile" };
export const RECOMMENDED_CARDS = ["media", "sound", "devices", "weather", "cpu", "system"];
export const LAUNCHERS = 4;

export interface Pick { size: Size; screens: number[] }
export type Picks = Record<string, Pick>;

export const recommendedPicks = (screens: number[]): Picks =>
  Object.fromEntries(Object.entries(RECOMMENDED).map(([type, size]) => [type, { size, screens: screens.slice(0, 1) }]));

export const countPicked = (p: Picks) => Object.keys(p).reduce((n, type) => n + (type === "launch" ? LAUNCHERS : 1), 0);

/**
 * One desk per screen. Widgets that stay chosen keep their place and content;
 * new ones fill the left column top to bottom, then wrap to the right.
 */
export function layout(
  picks: Picks,
  old: DeskData[],
  grids: { cols: number; rows: number }[],
  apps: TileItem[],
  id: () => string,
): DeskData[] {
  return grids.map((grid, screen) => {
    const before = old[screen] ?? EMPTY_DESK;
    const widgets: Widget[] = before.widgets.filter((w) => picks[w.type]?.screens.includes(screen));
    for (const [type, pick] of Object.entries(picks)) {
      if (!pick.screens.includes(screen) || widgets.some((w) => w.type === type)) continue;
      // on more than one screen: the copies share their content
      const link = pick.screens.length > 1 ? `shared-${type}` : undefined;
      for (let i = 0; i < (type === "launch" ? LAUNCHERS : 1); i++) {
        const data = type === "launch" ? apps[i] : undefined;
        const placed = firstFree(widgets, { id: id(), type, size: pick.size, x: 0, y: 0, link, data }, grid.cols, grid.rows);
        if (placed) widgets.push(placed);
      }
    }
    return { ...before, widgets, seeded: true };
  });
}
