/** Stash, Clipboard, Search and Performance tabs. */
import { useEffect, useState } from "react";
import { backend, type Found, type PathInfo, type Proc } from "../backend";
import { bytes, useHistory, useStore, useTopic } from "../shared/lib";
import { Empty, FileIcon, Icon, Spark, TextInput, Val } from "../shared/ui";

const open = (target: string) => void backend.call("open", { target });

export function Stash({ over }: { over: boolean }) {
  const [stash, setStash] = useStore<string[]>("stash", []);
  const [info, setInfo] = useState<PathInfo[]>([]);
  useEffect(() => void backend.call("path_info", { paths: stash }).then(setInfo), [stash]);
  return (
    <div className="tab">
      <div className="tabhead">
        <span className="t2 grow">{stash.length} stashed (references only, files stay where they are)</span>
        {stash.length > 0 && <>
          <button className="link" onClick={() => stash.forEach(open)}>Open all</button>
          <button className="link" onClick={() => setStash([])}>Clear all</button>
        </>}
      </div>
      <div className={`dropzone ${over ? "over" : ""}`}>
        {stash.length === 0 ? <Empty icon="tray" text="Drop files here to keep them handy" /> : info.map((f) => (
          <div key={f.path} className={`chipfile ${f.exists ? "" : "broken"}`} title={f.path}>
            <button onClick={() => open(f.path)} onContextMenu={(e) => { e.preventDefault(); void backend.call("reveal", { path: f.path }); }}>
              <FileIcon path={f.path} size={36} />
              <span>{f.name}</span>
            </button>
            <button className="x" title="Remove from stash (file stays)" onClick={() => setStash(stash.filter((p) => p !== f.path))}><Icon name="close" size={12} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Clipboard({ close }: { close: () => void }) {
  const clips = useTopic("clipboard") ?? [];
  const [filter, setFilter] = useState<"all" | "pinned">("all");
  const list = clips.filter((c) => filter === "all" || c.pinned);
  return (
    <div className="tab">
      <div className="tabhead">
        {(["all", "pinned"] as const).map((f) => <button key={f} className={`chip ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>{f === "all" ? "All" : "Pinned"}</button>)}
        <span className="grow" />
        <span className="t3 cap">Text only, kept in memory while Brim runs</span>
      </div>
      {list.length === 0 ? <Empty icon="clipboard" text="Copy something and it shows up here" /> : list.map((c) => (
        <div key={c.id} className="listrow clip">
          <button className="grow" disabled={c.skipped != null} onClick={() => void backend.call("clip", { id: c.id, action: "copy" }).then(close)}><span className="clamp">{c.text}</span></button>
          <button className={`iconbtn ${c.pinned ? "accent" : "hoveronly"}`} title="Pin" onClick={() => void backend.call("clip", { id: c.id, action: "pin" })}><Icon name="pin" /></button>
          <button className="iconbtn hoveronly" title="Delete" onClick={() => void backend.call("clip", { id: c.id, action: "delete" })}><Icon name="close" /></button>
        </div>
      ))}
    </div>
  );
}

export function Search({ close }: { close: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Found[]>([]);
  const [sel, setSel] = useState(0);
  const [recent, setRecent] = useStore<Found[]>("recent", []);
  useEffect(() => {
    setSel(0);
    if (!q.trim()) return setHits([]);
    let live = true;
    const t = setTimeout(() => void backend.call("search", { query: q }).then((h) => live && setHits(h)), 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  const list = q.trim() ? hits : recent;
  const run = (f: Found) => {
    open(f.path);
    setRecent([f, ...recent.filter((r) => r.path !== f.path)].slice(0, 6));
    (document.activeElement as HTMLElement | null)?.blur();
    close();
  };
  return (
    <div className="tab">
      <div className="searchbox">
        <Icon name="search" />
        <TextInput value={q} onChange={setQ} placeholder="Search apps, files, settings" onEnter={() => list[sel] && run(list[sel])}
          onKey={(e) => {
            if (e.key === "ArrowDown") setSel((s) => Math.min(list.length - 1, s + 1));
            if (e.key === "ArrowUp") setSel((s) => Math.max(0, s - 1));
          }} />
      </div>
      {q.trim() && hits.length === 0 && <Empty icon="search" text={`No matches for "${q}"`} />}
      {list.map((f, i) => (
        <div key={f.path}>
          {(i === 0 || list[i - 1].group !== f.group) && <div className="cap t3 group">{q.trim() ? f.group : i === 0 ? "Recent" : ""}</div>}
          <button className={`listrow ${i === sel ? "on" : ""}`} title={f.path} onClick={() => run(f)}>
            {f.group === "Settings" ? <Icon name="gear" size={18} /> : <FileIcon path={f.path} size={20} />}
            <span className="ell grow">{f.name}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

function Big({ label, k, pct, detail }: { label: string; k: "cpu" | "gpu" | "mem" | "disk"; pct: number | null | undefined; detail: string }) {
  const h = useHistory(k, 120);
  return (
    <div className="card perf">
      <div className="row-h between"><span className="t2 cap">{label}</span><span className="t2 cap">{detail}</span></div>
      <div className="xl"><Val v={pct != null ? Math.round(pct) : null} unit="%" /></div>
      <Spark data={h} h={50} w={119} points={120} area />
    </div>
  );
}

export function Performance() {
  const s = useTopic("system");
  const [procs, setProcs] = useState<Proc[]>([]);
  useEffect(() => {
    const load = () => void backend.call("processes", {}).then(setProcs);
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="tab">
      <div className="perfgrid">
        <Big label="CPU" k="cpu" pct={s?.cpu} detail={s?.cpu_ghz ? `${s.cpu_ghz.toFixed(2)} GHz` : ""} />
        <Big label="Memory" k="mem" pct={s ? (s.mem_used / s.mem_total) * 100 : null} detail={s ? `${bytes(s.mem_used)} of ${bytes(s.mem_total)}` : ""} />
        <Big label="GPU" k="gpu" pct={s?.gpu} detail={s?.gpu_temp != null ? `${s.gpu_temp}°` : ""} />
        <Big label="Disk C:" k="disk" pct={s?.disk_used != null && s.disk_total ? (s.disk_used / s.disk_total) * 100 : null} detail={s?.disk_total ? `${bytes(s.disk_used!)} used` : ""} />
      </div>
      <table className="procs">
        <thead><tr><th>Top processes</th><th>CPU</th><th>Memory</th></tr></thead>
        <tbody>{procs.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.cpu.toFixed(1)}%</td><td>{bytes(p.mem)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
