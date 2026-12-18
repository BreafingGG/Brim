/** The one typed surface between the UI and native code. */

export interface AudioDevice { id: string; name: string; detail: string; kind: string; is_default: boolean }
export interface AppSession { pid: number; name: string; volume: number; muted: boolean }
export interface AudioState {
  available: boolean;
  outputs: AudioDevice[];
  inputs: AudioDevice[];
  volume: number | null;
  muted: boolean | null;
  mic_muted: boolean | null;
  sessions: AppSession[];
}
export interface MediaState {
  title: string; artist: string; app: string; playing: boolean;
  position: number; duration: number; at: number; art: string | null;
  can_seek: boolean; can_next: boolean; can_prev: boolean;
  shuffle: boolean | null; repeat: number | null;
}
export interface SystemState {
  cpu: number; cpu_ghz: number | null; cpu_temp: number | null;
  mem_used: number; mem_total: number;
  gpu: number | null; vram_used: number | null; vram_total: number | null; gpu_temp: number | null;
  disk_used: number | null; disk_total: number | null;
  net_down: number; net_up: number; net_hour_down: number; net_hour_up: number; net_adapter: string | null; net_covered: number;
  battery: { percent: number; charging: boolean; seconds_left: number | null } | null;
}
export interface ConnectedDevice { id: string; name: string; category: string; battery: number | null }
export interface Download { name: string; path: string; size: number; active: boolean; partial: boolean; modified: number }
export interface Clip { id: number; text: string; skipped?: number | null; pinned: boolean; at: number }
export interface TrayIcon { hwnd: number; uid: number; title: string; icon: string | null }
export interface AppWindow { hwnd: number; title: string; path: string | null; active: boolean; id: string | null }
export interface Monitor {
  index: number; primary: boolean; x: number; y: number; w: number; h: number;
  work_x: number; work_y: number; work_w: number; work_h: number; scale: number;
}
export interface PathInfo { path: string; name: string; exists: boolean; kind: string; size: number }
export interface DesktopItem { path: string; name: string; kind: string; id: string }
export interface DesktopListing { dirs: string[]; items: DesktopItem[] }
export interface Found { path: string; name: string; group: string }
export interface Proc { name: string; cpu: number; mem: number }
export interface Shape { x: number; y: number; w: number; h: number; r: number; flat_top: boolean }
export interface TaskbarCfg { x: number; y: number; hide: boolean; style: string }

/** State pushed by the backend. `null` / `undefined` means "not available". */
export interface Topics {
  audio: AudioState;
  media: MediaState | null;
  system: SystemState;
  devices: ConnectedDevice[] | null;
  downloads: Download[];
  clipboard: Clip[];
  windows: AppWindow[];
  hotkey: { key: string; registered: boolean | null };
  netapps: { name: string; down: number; up: number }[] | null;
  tray: { lang: string | null; net: "wifi" | "ethernet" | "none"; icon: TrayIcon | null };
  page: string;
  desktop: DesktopListing | null;
}

export type MediaAction = "toggle" | "next" | "prev" | "seek" | "shuffle" | "repeat";

export interface Commands {
  state: [{ topic: keyof Topics }, unknown];
  monitors: [Record<string, never>, Monitor[]];
  store_get: [{ key: string }, unknown];
  store_set: [{ key: string; value: unknown }, null];
  region: [{ shapes: Shape[] | null }, null];
  input_focus: [{ on: boolean }, null];
  set_output: [{ id: string }, null];
  volume: [{ value: number }, null];
  mute: [{ muted: boolean }, null];
  mic_mute: [{ muted: boolean }, null];
  app_volume: [{ pid: number; value: number }, null];
  app_mute: [{ pid: number; muted: boolean }, null];
  media: [{ action: MediaAction; value?: number }, null];
  processes: [Record<string, never>, Proc[]];
  cycle_output: [Record<string, never>, null];
  wizard: [Record<string, never>, null];
  close_wizard: [Record<string, never>, null];
  recycle_count: [Record<string, never>, number | null];
  open: [{ target: string }, null];
  reveal: [{ path: string }, null];
  path_info: [{ paths: string[] }, PathInfo[]];
  desktop_synced: [Record<string, never>, null];
  desktop_items: [Record<string, never>, PathInfo[]];
  list_dir: [{ path: string }, PathInfo[]];
  icon: [{ path: string }, string | null];
  search: [{ query: string }, Found[]];
  clip: [{ id: number; action: "copy" | "pin" | "delete" }, null];
  focus_app: [{ hwnd: number }, null];
  refresh_devices: [Record<string, never>, null];
  tray_icons: [Record<string, never>, TrayIcon[] | null];
  tray_click: [{ hwnd: number; uid: number; action: "left" | "right" | "double" }, null];
  close_windows: [{ hwnds: number[] }, null];
  start_menu: [Record<string, never>, null];
  wallpaper: [{ x: number; y: number }, { image: string } | null];
  settings: [{ page?: string }, null];
  taskbar: [{ monitors: TaskbarCfg[] }, boolean];
  docks: [{ monitors: number[] }, null];
  quit: [Record<string, never>, null];
}

export type ViewKind = "notch" | "desk" | "dock" | "settings" | "wizard";

export interface Backend {
  mock: boolean;
  view: { kind: ViewKind; monitor: number };
  call<K extends keyof Commands>(name: K, args: Commands[K][0]): Promise<Commands[K][1]>;
  /** Raw backend events: topic updates, "store", "desk-command", ... */
  on(event: string, cb: (payload: any) => void): () => void;
  /** Files dropped onto this window. */
  onDrop(cb: (paths: string[], x: number, y: number) => void, over?: (on: boolean) => void): () => void;
}
