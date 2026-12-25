import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { appOf, endThere } from "./actions.tsx";
import { attempt, call, refreshList } from "./api.ts";
import { Icon } from "./icons.tsx";
import { ago, joined, plural, shortPath } from "./lib.ts";
import { toast, useApp } from "./state.ts";
import type { Health, Leftover, Point, Used, User, Users } from "./types.ts";
import { closeDialog, ErrorLine, openDialog, panel, Small, Soft, useMedia } from "./ui.tsx";

/* The state of the server: one line under the header, and the panel behind it. */
const round = (mb: number) => { const n = mb / 1024; return n < 10 ? n.toFixed(1) : String(Math.round(n)); };
const gb = (mb: number) => (mb < 1000 ? `${Math.round(mb)} MB` : `${round(mb)} GB`);
const span = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 172_800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86_400)} days`);
const worst = (h: Health) => (h.stale !== null ? "warn" : h.memory === "critical" || h.disk === "critical" ? "critical" : h.memory === "warn" || h.disk === "warn" ? "warn" : "ok");
export const serverPanel = () => void panel("Server", <ServerPanel />);

/** Always there, so a full server is no surprise. Never looks fine when the numbers are old. */
export function Meter() {
  const h = useApp((s) => s.health), phone = useMedia("(max-width: 800px)");
  if (!h || (phone && worst(h) === "ok")) return null;
  const level = worst(h), low = [h.memory !== "ok" && "memory", h.disk !== "ok" && "disk space"].filter(Boolean).join(" and ");
  const text = h.stale !== null ? `Recorder stopped ${span(h.stale)} ago` : low ? `${level === "critical" ? "Almost no" : "Low on"} ${low}${h.waits ? `, ${plural(h.waits, "session")} not open yet` : ""}` : "";
  return <button id="server" className={level} type="button" title="Memory and disk of the server" onClick={serverPanel}>
    {level === "ok" ? <Icon name="gauge" /> : <Icon name="alert" />}
    {text && <b>{text}</b>}
    {h.stale === null && <><span>{`${round(h.ram.free)} GB memory`}<i>{` of ${round(h.ram.total)} GB`}</i> free</span>
      {h.drive && <span className={text ? "more" : undefined}>{`${gb(h.drive.free)} disk`}<i> free</i></span>}</>}
  </button>;
}

/** On a phone the line is only there when something is wrong. Else this sign in the header opens the same panel. */
export function MeterButton() {
  const h = useApp((s) => s.health), phone = useMedia("(max-width: 800px)");
  return h && phone && worst(h) === "ok" ? <button id="meter" className="ico" type="button" aria-label="Server: memory and disk are fine" title="Memory and disk of the server" onClick={serverPanel}><Icon name="gauge" /></button> : null;
}

/* ---------- the panel ---------- */
function ServerPanel() {
  const h = useApp((s) => s.health), [found, setFound] = useState<Users | null>(null), [error, setError] = useState("");
  const load = async () => { try { setFound(await call<Users>("/api/server")); setError(""); } catch (e) { setError((e as Error).message); } };
  useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, 15_000); return () => clearInterval(t); }, []);
  return <div className="server">
    <State h={h} />
    <History h={h} />
    <h4>Claude sessions by memory</h4>
    {error && <ErrorLine>{error}</ErrorLine>}{found?.errors.map((e) => <ErrorLine key={e}>{e}</ErrorLine>)}
    {!found ? !error && <Soft>Measuring…</Soft> : <><Sessions users={found.users} /><Stacks of={found.stacks} /><Leftovers of={found.leftovers} /></>}
    <Disk />
  </div>;
}

/** In WSL there are two memories, so there it says whose it is. */
const ramName = (h: Health) => (h.system.wsl ? `${h.system.name} memory` : "Memory");
type TileProps = { name: string; value: string; word: string; /** Percent in use. */ used: number | null; level?: string; note?: string };
const Tile = ({ name, value, word, used, level = "ok", note }: TileProps) => <div className={`tile ${level}`}>
  <small>{name}</small><p><b>{value}</b> {word}</p>{used !== null && <div className="track"><i style={{ width: `${Math.min(100, Math.max(1, used))}%` }} /></div>}{note && <small>{note}</small>}</div>;
function State({ h }: { h: Health | null }) {
  if (!h) return <Soft>There are no measurements yet. The first ones come within a minute. If not, run hwee doctor in a terminal.</Soft>;
  const { ram, swap, windows: w, drive: d, system } = h, used = (free: number, total: number | null | undefined) => (total ? 100 * (1 - free / total) : null);
  return <>
    {h.stale !== null ? <p className="state warn"><Icon name="alert" />{`The recorder stopped ${span(h.stale)} ago, so these numbers are old and nothing warns you.`}</p>
      : worst(h) === "ok" ? <p className="state"><Icon name="check" />Memory and disk are fine.</p>
      : <p className={`state ${worst(h)}`}><Icon name="alert" /><span>{joined(h.memory === "critical" && "New sessions wait until there is more memory.")} {h.waits > 0 && `${plural(h.waits, "session")} from before the restart ${h.waits === 1 ? "opens" : "open"} again when there is more memory. Open one yourself if you need it now.`} {h.why.join(" ")}</span></p>}
    <div className="tiles4">
      <Tile name={ramName(h)} value={gb(ram.free)} word="free" used={used(ram.free, ram.total)} level={h.memory} note={h.stall > 1 ? `Programs waited ${Math.round(h.stall)}% of the time` : `of ${round(ram.total)} GB`} />
      {d && <Tile name={d.name} value={gb(d.free)} word="free" used={used(d.free, d.total)} level={h.disk} note={joined(d.total && `of ${gb(d.total)}`, d.file !== null && `${system.name} takes ${gb(d.file)}`)} />}
    </div>
    {(swap || w) && <details className="numbers rest"><summary>{swap && w ? "Swap and Windows memory" : w ? "Windows memory" : "Swap"}</summary><div className="tiles4">
      {swap && <Tile name="Swap" value={gb(swap.used)} word="used" used={(100 * swap.used) / swap.total} note={`of ${round(swap.total)} GB`} />}
      {w && <Tile name="Windows memory" value={gb(w.free)} word="free" used={used(w.free, w.total)} note={joined(w.total && `of ${round(w.total)} GB`, w.limit && `${Math.round((100 * w.commit) / w.limit)}% promised`)} />}
    </div></details>}
  </>;
}

/* ---------- charts ---------- */
const RANGES = [["day", "24 hours"], ["weeks", "14 days"]] as const;
type Range = (typeof RANGES)[number][0];
const clock = (t: number, range: Range) => new Date(t).toLocaleString([], range === "day" ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function History({ h }: { h: Health | null }) {
  const [range, setRange] = useState<Range>("day"), [points, setPoints] = useState<Point[] | null>(null), [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    let on = true;
    void attempt(null, async () => { const r = await call<{ points: Point[] }>(`/api/server/history?range=${range}`); if (on) { setPoints(r.points); setAt(null); } });
    return () => { on = false; };
  }, [range]);
  const ram = h?.ram, drive = h?.drive, has = (of: (p: Point) => number | null) => Boolean(points?.some((p) => of(p))), chart = { points: points ?? [], range, at, setAt };
  const columns = ([["Memory", (p) => p.ram], ["Swap used", (p) => p.swap], ["Windows", (p) => p.windows], ["Disk", (p) => p.disk]] as [string, (p: Point) => number | null][]).filter(([name, of]) => name === "Memory" || has(of));
  return <section>
    <div className="line"><h4>Free over time</h4><div className="chips">{RANGES.map(([v, name]) => <label key={v}><input type="radio" name="range" checked={v === range} onChange={() => setRange(v)} /><span>{name}</span></label>)}</div></div>
    {!points ? <Soft>Loading…</Soft> : points.length < 2 ? <Soft>Not enough measurements yet.</Soft> : <>
      <Chart name={h ? ramName(h) : "Memory"} {...chart} of={(p) => p.ram} top={ram?.total} marks={ram?.limits ? [["Warning", ram.limits.warn], ["Critical", ram.limits.critical]] : []} />
      <Chart name={drive?.name ?? "Disk"} {...chart} of={(p) => p.disk} marks={drive ? [["Warning", drive.warn], ["Critical", drive.critical]] : []} />
      {has((p) => p.windows) && <details className="numbers"><summary>Windows memory over time</summary><Chart name="Windows memory" {...chart} of={(p) => p.windows} /></details>}
      <details className="numbers"><summary>Show as a table</summary><div className="scroll"><table><thead><tr><th>Time</th>{columns.map(([name]) => <th key={name}>{name}</th>)}</tr></thead>
        <tbody>{[...points].reverse().map((p) => <tr key={p.t}><td>{clock(p.t, range)}</td>{columns.map(([name, of]) => { const v = of(p); return <td key={name}>{v === null ? "" : gb(v)}</td>; })}</tr>)}</tbody></table></div></details>
      <Soft>{`Each point is the lowest in ${range === "day" ? "10 minutes" : "2 hours"}.`}</Soft></>}
  </section>;
}
/** A round number over the highest value, so the lines of the grid have round names too. */
function ceil(mb: number): number { const n = Math.max(mb / 1024, .5), size = 10 ** Math.floor(Math.log10(n)); return ([1, 2, 4, 5, 6, 8, 10].find((k) => k * size >= n) ?? 10) * size * 1024; }
type ChartProps = { name: string; points: Point[]; range: Range; of: (p: Point) => number | null; top?: number; marks?: (readonly [string, number])[]; at: number | null; setAt: (i: number | null) => void };
/** One line, one axis. All three share the time under the pointer. */
function Chart({ name, points, range, of, top: most, marks = [], at, setAt }: ChartProps) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width))); seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  const H = 92, LEFT = 46, RIGHT = 8, TOP = 8, BOTTOM = 18, first = points[0].t, last = points.at(-1)!.t, values = points.map(of);
  const max = useMemo(() => most || ceil(Math.max(0, ...points.map((p) => of(p) ?? 0))), [points, most]);
  const x = (t: number) => LEFT + ((t - first) / (last - first)) * (width - LEFT - RIGHT), y = (v: number) => TOP + (1 - Math.min(v, max) / max) * (H - TOP - BOTTOM);
  if (values.every((v) => v === null)) return null;
  // The line stops where the recorder was off.
  const hole = (range === "day" ? 600_000 : 7_200_000) * 2.5, runs: number[][] = [];
  let before = -1;
  points.forEach((p, i) => { if (values[i] === null) return; if (before < 0 || p.t - points[before].t > hole) runs.push([]); runs.at(-1)!.push(i); before = i; });
  const path = (run: number[]) => run.map((i, n) => `${n ? "L" : "M"}${x(points[i].t).toFixed(1)} ${y(values[i]!).toFixed(1)}`).join("");
  const move = (e: React.PointerEvent) => {
    const t = first + ((e.clientX - box.current!.getBoundingClientRect().left - LEFT) / (width - LEFT - RIGHT)) * (last - first);
    setAt(points.reduce((best, p, i) => (Math.abs(p.t - t) < Math.abs(points[best].t - t) ? i : best), 0));
  };
  const v = at === null ? null : values[at], lowest = Math.min(...values.filter((n) => n !== null));
  return <figure className="chart">
    <figcaption><b>{name}</b><span>{v !== null && at !== null ? `${gb(v)} free, ${clock(points[at].t, range)}` : `lowest ${gb(lowest)}`}</span></figcaption>
    <div ref={box} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
      <svg width={width} height={H} role="img" aria-label={`${name} free, lowest ${gb(lowest)}`}>
        {[0, .5, 1].map((k) => <g key={k}><line className="grid" x1={LEFT} x2={width - RIGHT} y1={y(k * max)} y2={y(k * max)} /><text x={LEFT - 6} y={y(k * max) + 4} textAnchor="end">{k ? gb(k * max) : "0"}</text></g>)}
        {marks.filter(([, m]) => m < max).map(([label, m]) => <line key={label} className={`limit ${label.toLowerCase()}`} x1={LEFT} x2={width - RIGHT} y1={y(m)} y2={y(m)}><title>{`${label} under ${gb(m)}`}</title></line>)}
        {runs.map((run) => <g key={run[0]}>{run.length > 1 && <path className="area" d={`${path(run)}L${x(points[run.at(-1)!].t).toFixed(1)} ${y(0)}L${x(points[run[0]].t).toFixed(1)} ${y(0)}Z`} />}<path className="data" d={run.length > 1 ? path(run) : `${path(run)}h.1`} /></g>)}
        <text x={LEFT} y={H - 3}>{clock(first, range)}</text><text x={width - RIGHT} y={H - 3} textAnchor="end">{clock(last, range)}</text>
        {at !== null && <><line className="cross" x1={x(points[at].t)} x2={x(points[at].t)} y1={TOP} y2={H - BOTTOM} />{v !== null && <circle cx={x(points[at].t)} cy={y(v)} r="4" />}</>}
      </svg>
    </div>
    {marks.length > 0 && <small className="limits">{marks.map(([label, m]) => <span key={label} className={label.toLowerCase()}><i />{`${label} under ${gb(m)}`}</span>)}</small>}
  </figure>;
}

/* ---------- who uses it ---------- */
const HOURS = 4;
const canEnd = (u: User) => u.session?.control === "full" || u.session?.control === "background";
/** Only what this dashboard runs. A terminal is closed one at a time, and never by "Close idle": you may have typed something there. */
const isIdle = (u: User) => canEnd(u) && u.session!.status === "idle" && (u.idle ?? 0) >= HOURS * 3600;
const nameOf = (u: User) => u.session?.title ?? (u.own ? "Hwee's own, for tickets and pull requests" : u.where.includes("/spare") ? "Ready for the next background session" : "A Claude process that no list shows");
const processes = (n: number) => `${n} process${n === 1 ? "" : "es"}`;
const sum = (all: { mb: number }[]) => all.reduce((n, x) => n + x.mb, 0);
/** What ends, by name, before anything does. */
function confirmList(title: string, text: string, rows: { key: number; name: string; note: string }[], action: string, fn: () => Promise<unknown>) {
  const run = (button: HTMLButtonElement) => attempt(button, async () => { try { await fn(); } finally { await refreshList(); serverPanel(); } });
  openDialog(<><h3>{title}</h3><p>{text}</p><ul className="ends">{rows.map((r) => <li key={r.key}><b>{r.name}</b><small>{r.note}</small></li>)}</ul>
    <div className="actions"><button className="btn" type="button" onClick={serverPanel}>Cancel</button><button className="btn primary" type="button" onClick={(e) => void run(e.currentTarget)}>{action}</button></div></>);
}
function endUsers(users: User[], many: boolean) {
  const one = users[0].session!, stop = !many && one.control === "background";
  confirmList(many ? `Close ${plural(users.length, "idle session")}?` : `${stop ? "Stop" : "Close"} "${one.title}"?`, `${!many && one.status === "busy" ? "Claude is working now, and that work stops. " : ""}This gives back about ${gb(sum(users))}. The conversations are saved: your next message opens one again.`,
    users.map((u) => ({ key: u.pid, name: nameOf(u), note: joined(u.where, gb(u.mb), u.idle ? `idle ${span(u.idle)}` : null) })), many ? `Close ${users.length}` : stop ? "Stop session" : "Close session",
    async () => {
      // One of them can have got work while you read the list.
      const now = many ? new Set((await call<Users>("/api/server")).users.filter(isIdle).map((u) => u.pid)) : null, go = users.filter((u) => !now || now.has(u.pid)), failed: string[] = [];
      for (const { session: s } of go) try { await call(`/api/sessions/${s!.id}/${s!.control === "background" ? "stop" : "close"}`, { profile: s!.profile }); } catch (e) { failed.push(`${s!.title}: ${(e as Error).message}`); }
      toast(failed.length ? failed.join(" ") : `Closed ${plural(go.length, "session")}.${go.length < users.length ? ` ${users.length - go.length} had new work and stayed open.` : ""}`);
    });
}
function Sessions({ users }: { users: User[] }) {
  const [all, setAll] = useState(false), idle = users.filter(isIdle), shown = all ? users : users.slice(0, 6), most = Math.max(1, ...users.map((u) => u.mb));
  return <>
    <Soft>{`${processes(users.length)}, ${gb(sum(users))} together.`}</Soft>
    <ul className="uses">{shown.map((u) => <li key={u.pid}>
      <div><b>{nameOf(u)}</b><small>{joined(shortPath(u.where), u.session?.control === "view" && `in ${appOf(u.session.held)}`, u.session?.status === "busy" && "working", u.session?.status === "needs-you" && "waits for you", u.session?.status === "idle" && u.idle && u.idle > 600 && `idle ${span(u.idle)}`)}</small><div className="track"><i style={{ width: `${(100 * u.mb) / most}%` }} /></div></div>
      <span className="size">{gb(u.mb)}{u.limitGb > 0 && <small>{`of ${u.limitGb} GB`}</small>}</span>
      {u.session?.held ? <button className="mini" type="button" onClick={() => endThere(u.session!, u.session!.held!)}>Close</button> : canEnd(u) ? <button className="mini" type="button" onClick={() => endUsers([u], false)}>{u.session!.control === "background" ? "Stop" : "Close"}</button> : <span className="mini none" />}
    </li>)}</ul>
    <div className="line">{users.length > 6 && <Small label={all ? "Show less" : `Show all ${users.length}`} onClick={() => setAll(!all)} />}{idle.length > 0 && <button className="btn" type="button" onClick={() => endUsers(idle, true)}>{`Close ${idle.length} idle for over ${HOURS} hours (${gb(sum(idle))})`}</button>}</div>
  </>;
}
const KINDS: Record<string, string> = { browser: "Test browser", server: "Dev server", test: "Tests", mcp: "MCP server", build: "Build" };
const kind = (cls: string) => KINDS[cls] ?? `${cls[0].toUpperCase()}${cls.slice(1)}`;
function Stacks({ of }: { of: Users["stacks"] }) {
  const own = of.filter((s) => s.owner !== "orphan");
  if (!own.length) return null;
  return <><h4>Tests and dev servers</h4><ul className="uses">{own.map((s) => <li key={`${s.where} ${s.cls} ${s.owner}`}><div><b>{kind(s.cls)}</b><small>{joined(s.where === "?" ? "folder not known" : s.where, s.ports.length > 0 && `port ${s.ports.join(", ")}`, s.owner === "human" ? "started by you" : "started by a session")}</small></div><span className="size">{gb(s.mb)}</span></li>)}</ul></>;
}
function Leftovers({ of }: { of: Leftover[] }) {
  // One that is young, or that shares a folder with a session, is not chosen for you: something may still use it.
  const sure = (l: Leftover) => !l.near && l.age > 3600, [picked, setPicked] = useState<Record<number, boolean>>({}), isOn = (l: Leftover) => picked[l.pid] ?? sure(l), chosen = of.filter(isOn);
  if (!of.length) return null;
  return <><h4>Left over</h4><Soft>The session or the terminal that started these is gone. They can go, unless you know that you still use one.</Soft>
    <details className="numbers"><summary>{`${processes(of.length)}, ${gb(sum(of))}`}</summary><ul className="uses">{of.map((l) => <li key={l.pid}><label><input type="checkbox" checked={isOn(l)} onChange={(e) => setPicked({ ...picked, [l.pid]: e.target.checked })} /><span><b>{kind(l.cls)}</b><small>{joined(l.where, `${span(l.age)} old`, l.near && "a session works in this folder")}</small><code>{l.args}</code></span></label><span className="size">{gb(l.mb)}</span></li>)}</ul></details>
    {chosen.length > 0 && <div className="line"><button className="btn" type="button" onClick={() => confirmList(`End ${processes(chosen.length)}?`, `This gives back about ${gb(sum(chosen))}.`, chosen.map((l) => ({ key: l.pid, name: kind(l.cls), note: joined(l.where, gb(l.mb), `${span(l.age)} old`) })), `End ${chosen.length}`,
      async () => { await call("/api/server/end", { pids: chosen.map((l) => l.pid) }); toast("Ended."); })}>{`End ${chosen.length} (${gb(sum(chosen))})`}</button></div>}</>;
}

/* ---------- what fills the disk ---------- */
let measured: { at: number; places: Used[] } | null = null;
function Disk() {
  const [found, setFound] = useState(measured), [busy, setBusy] = useState(false);
  const keep = (places: Used[]) => setFound((measured = { at: Date.now(), places }));
  const measure = async () => { setBusy(true); await attempt(null, async () => keep((await call<{ places: Used[] }>(`/api/server/disk${found ? "?fresh=1" : ""}`)).places)); setBusy(false); };
  const empty = (p: Used) => confirmList(`Empty "${p.name}"?`, `${p.note}. ${p.mb ? `At most ${gb(p.mb)} comes back.` : ""}`, [], "Empty it", async () => { measured = { at: Date.now(), places: (await call<{ places: Used[] }>("/api/server/clean", { id: p.id })).places }; toast("Emptied."); });
  return <><h4>What fills the disk</h4>
    {found && <ul className="uses">{found.places.map((p) => <li key={p.id}><div><b>{p.name}</b><small>{p.note}</small></div><span className="size">{p.mb === null ? "took too long" : gb(p.mb)}</span>{p.clean ? <button className="mini" type="button" onClick={() => empty(p)}>Empty</button> : <span className="mini none" />}</li>)}</ul>}
    <div className="line"><button className="btn" type="button" disabled={busy} onClick={() => void measure()}>{busy ? "Measuring, up to 2 minutes…" : found ? "Measure again" : "Measure the big folders"}</button>{found && <small>{`Measured ${ago(found.at)}${ago(found.at) === "now" ? "" : " ago"}`}</small>}</div></>;
}

export const tellFull = (why: string) => openDialog(<><h3>No room for a new session</h3><p>{why} What you wrote stays in the box.</p>
  <div className="actions"><button className="btn" type="button" onClick={closeDialog}>OK</button><button className="btn primary" type="button" onClick={serverPanel}>See what to close</button></div></>);
/** The server is short of memory or disk. True: open the session anyway. */
export const askAnyway = (why: string) => new Promise<boolean>((done) => {
  openDialog(<Anyway why={why} done={done} />);
});
function Anyway({ why, done }: { why: string; done: (yes: boolean) => void }): ReactNode {
  useEffect(() => () => done(false), []); // Esc, or another window: counts as no when nothing was said before
  return <><h3>The server is short of room</h3><p>{why} One more session can slow down the others, or end them.</p>
    <div className="actions"><button className="btn" type="button" onClick={serverPanel}>See what to close</button><button className="btn primary" type="button" onClick={() => { done(true); closeDialog(); }}>Open anyway</button></div></>;
}
