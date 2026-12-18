/** Media and sound controls used by the notch, widgets and dock. */
import { useState } from "react";
import { backend, type AudioState, type MediaState } from "../backend";
import { applyProfile, useNow, useStore, mmss, type Profile } from "./lib";
import { Art, Icon, Slider } from "./ui";

export const media = (action: Parameters<typeof backend.call<"media">>[1]["action"], value?: number) =>
  void backend.call("media", { action, value });

export function Seek({ m, times = true }: { m: MediaState; times?: boolean }) {
  useNow(m.playing ? 500 : 3600_000);
  const [scrub, setScrub] = useState<number | null>(null);
  const played = Math.min(m.duration, m.position + (m.playing ? (Date.now() - m.at) / 1000 : 0));
  const pos = scrub != null ? scrub * m.duration : played;
  // the player is told only on release
  const bar = (
    <Slider className={`seek ${m.can_seek ? "" : "noseek"}`} value={m.duration ? played / m.duration : 0} wheel={false}
      disabled={!m.can_seek || !m.duration} onScrub={setScrub} onCommit={(v) => media("seek", v * m.duration)} />
  );
  if (!times) return bar;
  return (
    <div className="seekrow">
      <span>{m.duration ? mmss(pos) : "—"}</span>{bar}<span>{m.duration ? mmss(m.duration) : "—"}</span>
    </div>
  );
}

export function Transport({ m, size = 18 }: { m: MediaState | null | undefined; size?: number }) {
  return (
    <div className="transport">
      <button className="iconbtn" title="Previous" disabled={!m?.can_prev} onClick={() => media("prev")}><Icon name="prev" size={size} /></button>
      <button className="iconbtn play" title={m?.playing ? "Pause" : "Play"} disabled={!m} onClick={() => media("toggle")}><Icon name={m?.playing ? "pause" : "play"} size={size} fill /></button>
      <button className="iconbtn" title="Next" disabled={!m?.can_next} onClick={() => media("next")}><Icon name="next" size={size} /></button>
    </div>
  );
}

export function TrackRow({ m, art = 56 }: { m: MediaState; art?: number }) {
  return (
    <div className="trackrow">
      <Art src={m.art} size={art} />
      <div className="grow">
        <div className="title ell">{m.title || "Unknown title"}</div>
        <div className="t2 ell">{m.artist}</div>
        <div className="t3 cap ell">{m.app}</div>
      </div>
      <Transport m={m} />
    </div>
  );
}

export const currentOutput = (a?: AudioState) => a?.outputs.find((d) => d.is_default);

/** Device list with switching, failure and profile rows. */
export function OutputPicker({ audio, onDone, title = true }: { audio?: AudioState; onDone?: () => void; title?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profiles] = useStore<Profile[]>("profiles", []);

  async function run(id: string, action: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await action();
      setTimeout(() => onDone?.(), 300);
    } catch (e) {
      setError(`Couldn't switch: ${String(e)}. Still on ${currentOutput(audio)?.name ?? "the previous device"}.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="picker">
      {title && (
        <div className="pickhead">
          <span className="cap t2">Output</span>
          <button className="link" onClick={() => void backend.call("open", { target: "ms-settings:sound" })}>Sound settings ↗</button>
        </div>
      )}
      {audio && !audio.available && <div className="danger cap">Output switching unavailable on this PC</div>}
      {audio && audio.outputs.length === 0 && <div className="t2">No output devices found</div>}
      {audio?.outputs.map((d) => (
        <button key={d.id} className={`row ${d.is_default ? "on" : ""}`} disabled={busy !== null}
          onClick={() => !d.is_default && run(d.id, () => backend.call("set_output", { id: d.id }))}>
          <Icon name={d.kind} />
          <span className="grow"><span className="ell">{d.name}</span><span className="t3 cap ell">{d.detail}</span></span>
          {busy === d.id ? <span className="spinner" /> : <span className={`radio ${d.is_default ? "on" : ""}`} />}
        </button>
      ))}
      {profiles.length > 0 && (
        <div className="profiles">
          {profiles.map((p) => (
            <button key={p.id} className="chip" disabled={busy !== null} onClick={() => run(p.id, () => applyProfile(p))}>{p.name}</button>
          ))}
        </div>
      )}
      {error && <div className="danger cap shake">{error}</div>}
    </div>
  );
}
