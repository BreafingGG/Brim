/** Browser-only backend with sample data, for `npm run dev`. */
import type { Backend, Commands, PathInfo, Topics, ViewKind } from "./types";

const listeners = new Map<string, Set<(p: any) => void>>();
const emit = (event: string, payload: unknown) => listeners.get(event)?.forEach((f) => f(payload));

const topics: Topics = {
  audio: {
    available: true,
    outputs: [
      { id: "spk", name: "Speakers", detail: "Sample Audio", kind: "speakers", is_default: true },
      { id: "hp", name: "Headphones", detail: "Bluetooth · Sample", kind: "headphones", is_default: false },
    ],
    inputs: [{ id: "mic", name: "Microphone", detail: "Sample", kind: "mic", is_default: true }],
    volume: 0.62, muted: false, mic_muted: false,
    sessions: [
      { pid: 1, name: "Music", volume: 0.8, muted: false },
      { pid: 2, name: "Chat", volume: 0.45, muted: false },
      { pid: 3, name: "Browser", volume: 0.5, muted: true },
    ],
  },
  media: {
    title: "Midnight Signal", artist: "Lumen Park", app: "Sample", playing: true,
    position: 130, duration: 195, at: Date.now(), art: null,
    can_seek: true, can_next: true, can_prev: true, shuffle: false, repeat: 0,
  },
  system: {
    cpu: 17, cpu_ghz: 5, cpu_temp: null, mem_used: 12.4 * 2 ** 30, mem_total: 32 * 2 ** 30,
    gpu: 4, vram_used: 2 * 2 ** 30, vram_total: 12 * 2 ** 30, gpu_temp: 42,
    disk_used: 480e9, disk_total: 1000e9, net_down: 1.4e6, net_up: 120e3,
    net_hour_down: 4.2e9, net_hour_up: 300e6, net_adapter: "Ethernet", net_covered: 600, battery: null,
  },
  devices: [
    { id: "m", name: "Wireless mouse", category: "", battery: 85 },
    { id: "h", name: "Headset", category: "", battery: 88 },
    { id: "k", name: "Keyboard", category: "", battery: null },
  ],
  downloads: [{ name: "wallpapers.zip", path: "C:\\Sample\\wallpapers.zip", size: 45e6, active: false, partial: false, modified: Date.now() / 1000 }],
  clipboard: [{ id: 1, text: "Sample clipboard entry", pinned: false, at: Date.now() }],
  windows: [{ hwnd: 1, title: "Sample browser", path: "C:\\Sample\\browser.exe", id: "C:\\Sample\\browser.exe", active: true }],
  hotkey: { key: "O", registered: true },
  page: "",
  netapps: [{ name: "browser", down: 3e9, up: 2e8 }, { name: "chat", down: 4e8, up: 1e8 }, { name: "System", down: 1e8, up: 2e7 }],
  tray: { lang: "ENG", net: "ethernet", icon: null },
  desktop: null,
};

/** A bright drawn picture, the hard case for text on glass. */
function samplePicture() {
  const c = document.createElement("canvas");
  [c.width, c.height] = [960, 640];
  const g = c.getContext("2d")!;
  g.fillStyle = "#f4efe6";
  g.fillRect(0, 0, 960, 640);
  for (const [x, y, r, color] of [[300, 80, 190, "#ff9d5c"], [640, 260, 240, "#4fb3ff"], [480, 40, 90, "#ffffff"], [200, 420, 200, "#8a5cf6"]] as const) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  return c.toDataURL();
}

const sample: PathInfo[] = ["Projects:folder", "Notes.txt:document", "Photo.png:image", "Clip.mp4:video"].map((s) => {
  const [name, kind] = s.split(":");
  return { name, kind, path: "C:\\Sample\\" + name, exists: true, size: 1000 };
});

function set<K extends keyof Topics>(topic: K, value: Topics[K]) {
  topics[topic] = value;
  emit(topic, value);
}

function handle(name: keyof Commands, args: any): unknown {
  const audio = topics.audio;
  const media = topics.media;
  switch (name) {
    case "state": return topics[args.topic as keyof Topics];
    case "monitors":
      return [{ index: 0, primary: true, x: 0, y: 0, w: innerWidth, h: innerHeight, work_x: 0, work_y: 0, work_w: innerWidth, work_h: innerHeight, scale: 1 }];
    case "store_get": return JSON.parse(localStorage.getItem("brim:" + args.key) ?? "null");
    case "store_set":
      localStorage.setItem("brim:" + args.key, JSON.stringify(args.value));
      emit("store", args);
      return null;
    case "tray_icons": return ["Chat", "Music", "Updates", "Capture", "Mouse", "Security", "Bluetooth"].map((title, i) => ({ hwnd: 100 + i, uid: i, title, icon: null }));
    case "wallpaper": return { image: samplePicture() };
    case "set_output": return set("audio", { ...audio, outputs: audio.outputs.map((d) => ({ ...d, is_default: d.id === args.id })) });
    case "volume": return set("audio", { ...audio, volume: args.value });
    case "mute": return set("audio", { ...audio, muted: args.muted });
    case "mic_mute": return set("audio", { ...audio, mic_muted: args.muted });
    case "app_volume":
    case "app_mute":
      return set("audio", { ...audio, sessions: audio.sessions.map((s) => (s.pid === args.pid ? { ...s, volume: args.value ?? s.volume, muted: args.muted ?? s.muted } : s)) });
    case "media":
      if (media) set("media", { ...media, at: Date.now(), playing: args.action === "toggle" ? !media.playing : media.playing, position: args.action === "seek" ? args.value : media.position });
      return null;
    case "processes": return [{ name: "sample", cpu: 3.2, mem: 4e8 }];
    case "path_info": return (args.paths as string[]).map((p) => sample.find((s) => s.path === p) ?? { path: p, name: p.split("\\").pop() ?? p, kind: "document", exists: true, size: 0 });
    case "desktop_synced": return null;
    case "desktop_items":
    case "list_dir": return sample;
    case "search": return sample.filter((s) => s.name.toLowerCase().includes(args.query.toLowerCase())).map((s) => ({ path: s.path, name: s.name, group: "Files" }));
    case "clip":
      return set("clipboard", args.action === "delete" ? topics.clipboard.filter((c) => c.id !== args.id) : topics.clipboard.map((c) => (c.id === args.id && args.action === "pin" ? { ...c, pinned: !c.pinned } : c)));
    case "taskbar": return true;
    case "recycle_count": return 0;
    default: return null;
  }
}

export function mockBackend(): Backend {
  const q = new URLSearchParams(location.search);
  return {
    mock: true,
    view: { kind: (q.get("view") ?? "settings") as ViewKind, monitor: Number(q.get("monitor") ?? 0) },
    call: async (name, args) => handle(name, args) as any,
    on(event, cb) {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set.add(cb));
      return () => void set.delete(cb);
    },
    onDrop: () => () => {},
  };
}
