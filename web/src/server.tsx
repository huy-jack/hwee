import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { appOf, hrefOf, losses, lost } from "./actions.tsx";
import { attempt, call, message, refreshList } from "./api.ts";
import { Icon } from "./icons.tsx";
import { ago, dialog, joined, plural, shortPath } from "./lib.ts";
import { sawUntil, useApp } from "./state.ts";
import type { Health, Leftover, Point, Stops, Used, User, Users } from "./types.ts";
import { closeDialog, ErrorLine, openDialog, panel, Soft, useMedia } from "./ui.tsx";
import { canTick, change, isOurs, merge, type Row } from "./uses.ts";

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
  const h = useApp((s) => s.health), [found, setFound] = useState<Users | null>(null), [error, setError] = useState(""), asks = useAsks();
  const load = async () => { try { setFound(await call<Users>("/api/server")); setError(""); } catch (e) { setError(message(e)); } };
  useEffect(() => { void load(); const again = () => { if (!document.hidden) void load(); }, t = setInterval(again, 15_000); document.addEventListener("visibilitychange", again); return () => { clearInterval(t); document.removeEventListener("visibilitychange", again); }; }, []);
  return <div className="server">
    <State h={h} />
    <h4>Claude sessions</h4>
    {error && <ErrorLine>{error}</ErrorLine>}{found?.errors.map((e) => <ErrorLine key={e}>{e}</ErrorLine>)}
    {!found ? !error && <Soft>Measuring…</Soft> : <><Sessions users={found.users} asks={asks} load={load} /><Stacks of={found.stacks} /><Leftovers of={found.leftovers} asks={asks} load={load} /></>}
    <Later h={h} />
    <Disk asks={asks} />
  </div>;
}

/* ---------- a question, in the place of the thing it is about ---------- */
type Question = { /** Where it shows. */ at: string; text: string; yes: string; no?: string; fn: () => unknown };
type Asks = { now: Question | null; set: (q: Question | null) => void };
/** What is under your pointer just moved, so a press is not taken for a moment: it was meant for something else. 500 ms is a slow double click. */
let moved = 0;
const move = () => { moved = Date.now(); };
const isSteady = () => Date.now() - moved >= 500;
/** The focus goes back to what the question was about, never to a button of the next one. */
const leave = () => document.querySelector(".server .asked")?.parentElement?.focus({ preventScroll: true });
function useAsks(): Asks {
  const [now, put] = useState<Question | null>(null), set = (q: Question | null) => { move(); if (!q) leave(); put(q); };
  // Esc, or Back on a phone, takes away the question first. The window hears it only after this.
  useEffect(() => {
    if (!now) return;
    const box = dialog(), stop = (e: Event) => { if (e.target === box && document.querySelector(".server .asked") /* what it was about can be gone */) { e.preventDefault(); e.stopImmediatePropagation(); set(null); } };
    box.addEventListener("cancel", stop, true);
    return () => box.removeEventListener("cancel", stop, true);
  }, [now]);
  return { now, set };
}
function Asked({ asks: { now, set }, at }: { asks: Asks; at: string }) {
  const box = useRef<HTMLDivElement>(null), q = now?.at === at ? now : null;
  useEffect(() => { if (q) { box.current!.focus({ preventScroll: true }); box.current!.scrollIntoView({ block: "nearest" }); } }, [q]);
  return q && <div ref={box} className="asked" role="group" aria-label={q.text} tabIndex={-1}><p>{q.text}</p>
    <div className="actions"><button className="btn" type="button" onClick={() => set(null)}>{q.no ?? "Cancel"}</button><button className="btn primary" type="button" onClick={() => { if (isSteady()) { set(null); q.fn(); } }}>{q.yes}</button></div></div>;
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
/** Folded, because it says what was, and not what you can do now. */
function Later({ h }: { h: Health | null }) {
  const [open, setOpen] = useState(false);
  return <details className="numbers later" onToggle={(e) => { if (e.target === e.currentTarget) setOpen(e.currentTarget.open); }}><summary>Memory and disk over time</summary>{open && <History h={h} />}</details>;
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
const nameOf = (u: User) => u.session?.title ?? (u.own ? "Hwee's own, for tickets and pull requests" : u.where.includes("/spare") ? "Ready for the next background session" : "A Claude process that no list shows");
const processes = (n: number) => `${n} process${n === 1 ? "" : "es"}`;
const sum = (all: { mb: number }[]) => all.reduce((n, x) => n + x.mb, 0);
const isStop = (u: User) => u.session?.control === "background";
function Sessions({ users, asks, load }: { users: User[]; asks: Asks; load: () => Promise<void> }) {
  const [rows, setRows] = useState<Row[]>(() => merge([], users)), [run, setRun] = useState(""), [said, setSaid] = useState(""), works = useRef(false), idleHours = useApp((s) => s.settings.idleHours);
  useEffect(() => setRows((was) => { const next = merge(was, users); if (next.length < was.length) move(); return next; }), [users]);
  const put = (u: User, part: Partial<Row>) => setRows((was) => change(was, u.pid, part));
  const ask = (u: User, text: string) => asks.set({ at: `s${u.pid}`, text, yes: isStop(u) ? "Stop session" : "Close session", no: "Keep it open", fn: () => void one(u, true) });
  /** Gives what would stop with it. Then nothing closed. `blind`: nobody can say what would stop. `sure`: you said yes to that. */
  const close = async (u: User, sure: boolean): Promise<{ closed: boolean; stops?: Stops; blind?: true }> => {
    const s = u.session!, to = (path: string, body: object = {}) => call<{ stops?: Stops | null }>(`/api/sessions/${s.id}/${path}`, body);
    put(u, { step: "closing", note: undefined, tick: false });
    try {
      // The session service looks before it closes its own. For one in the background only this page can, and the last measurement can be old.
      if (isStop(u) && !sure) { const status = (await call<Users>("/api/server")).users.find((x) => x.pid === u.pid)?.session?.status; if (status && status !== "idle") { put(u, { step: undefined }); return { closed: false, stops: { status, work: [] } }; } }
      const { stops } = s.held ? await to("end", { profile: s.profile, pid: s.held.pid }) : isStop(u) ? await to("stop", { profile: s.profile }) : await to(sure ? "close" : "closeidle");
      if (stops) { put(u, { step: undefined }); return { closed: false, stops }; }
      sawUntil(s.id, s.answeredAt); put(u, { step: "closed" });
      return { closed: true };
    } catch (e) {
      const old = !sure && !s.held && !isStop(u) && (e as { status?: number }).status === 404; // the session service is from before 1.27, and cannot look first
      put(u, { step: undefined, note: old ? undefined : message(e) });
      return old ? { closed: false, blind: true } : { closed: false };
    }
  };
  const saved = "The conversation is saved. Your next message opens it again.";
  const one = async (u: User, sure: boolean) => {
    const { stops, blind } = await close(u, sure);
    if (stops || blind) ask(u, `${lost(stops ?? { status: "idle", work: [] })} ${saved}`);
    void refreshList(); void load();
  };
  const press = (u: User, row: HTMLElement) => {
    if (!isSteady() || works.current) return;
    row.focus({ preventScroll: true });
    const s = u.session!;
    if (s.held) ask(u, `It closes in ${appOf(s.held)}. The conversation is saved. ${losses(s, s.held)}`);
    else if (s.status !== "idle") ask(u, `${lost({ status: s.status, work: [] })} ${saved}`);
    else void one(u, false);
  };
  const ticked = rows.filter((r) => r.tick && canTick(r)).map((r) => r.user), open = rows.filter((r) => !r.step).map((r) => r.user), ticks = rows.some(canTick), most = Math.max(1, ...rows.map((r) => r.user.mb));
  const many = async (chosen: User[], sure = false) => {
    if (works.current) return;
    works.current = true; asks.set(null); setSaid(""); setRun("Looking again…");
    let back = 0, n = 0, gone = 0, first: [User, Stops] | null = null;
    const unseen: User[] = [];
    try {
      // One of them can have got work since you ticked it.
      const { users: now, errors } = await call<Users>("/api/server");
      if (errors.length) throw new Error(`Nothing was closed. ${errors.join(" ")}`);
      for (const [i, u] of chosen.entries()) {
        const s = now.find((x) => x.pid === u.pid)?.session;
        setRun(`Closing ${i + 1} of ${chosen.length}…`);
        if (s?.id !== u.session!.id) { gone++; put(u, { step: "ended", tick: false }); continue; }
        if (s.status !== "idle") { put(u, { tick: false, note: "It has new work, so it stays open." }); continue; }
        const { closed, stops, blind } = await close(u, sure);
        if (closed) { n++; back += u.mb; } else if (blind) unseen.push(u); else if (stops && !first) first = [u, stops]; else if (stops) put(u, { note: `${stops.work.length ? "Something still runs in it" : "It has new work"}, so it stays open.` });
      }
      setSaid(`Closed ${plural(n, "session")}${n ? `, about ${gb(back)} back` : ""}.${n + gone < chosen.length ? ` ${chosen.length - n - gone} still open.` : ""}`);
      // This session service is from before 1.27: one question for all of them, else you would press Close for each one again.
      if (unseen.length) asks.set({ at: "all", text: `Hwee cannot see if a command still runs in ${unseen.length === 1 ? "this session" : `these ${unseen.length} sessions`}. Such a command stops too. The conversations are saved.`, yes: `Close ${unseen.length}`, no: "Keep them open", fn: () => void many(unseen, true) });
      else if (first) ask(first[0], `${lost(first[1])} ${saved}`);
    } catch (e) { setSaid(message(e)); } finally { works.current = false; setRun(""); move(); void refreshList(); void load(); }
  };
  return <section>
    <Soft>{`${processes(open.length)}, ${gb(sum(open))} together.`}</Soft>
    <ul className="uses">{rows.map((r) => <SessionRow key={r.user.pid} row={r} ticks={ticks} most={most} asks={asks} busy={run !== ""} tick={(tick) => put(r.user, { tick })} press={press} />)}</ul>
    <div className="line" tabIndex={-1}><Asked asks={asks} at="all" /></div>
    {rows.some((r) => isOurs(r.user)) && <div className="pickbar"><span role="status">{run || said}</span><a href="#/settings/sessions" onClick={closeDialog}>{idleHours ? `Automatic close: after ${idleHours} hours` : "Automatic close: off"}</a>
      {(ticked.length > 0 || run) && <button className="btn primary" type="button" disabled={run !== ""} onClick={() => { if (isSteady()) void many(ticked); }}>{ticked.length ? `Close ${ticked.length} selected (${gb(sum(ticked))})` : "Closing…"}</button>}</div>}
  </section>;
}
type SessionRowProps = { row: Row; /** Some row has a tick box, so all names start at the same place. */ ticks: boolean; most: number; asks: Asks; busy: boolean; tick: (on: boolean) => void; press: (u: User, row: HTMLElement) => void };
function SessionRow({ row, ticks, most, asks, busy, tick, press }: SessionRowProps) {
  const { user: u, step, note } = row, s = u.session, name = nameOf(u), word = isStop(u) ? "Stop" : "Close", asked = asks.now?.at === `s${u.pid}`;
  const now = step === "closing" ? "Closing…" : step === "closed" ? `${isStop(u) ? "Stopped" : "Closed"}, about ${gb(u.mb)} back` : step === "ended" ? "It ended" : null;
  return <li className={step} tabIndex={-1}>
    {canTick(row) ? <label className="tick"><input type="checkbox" aria-label={`Select ${name}`} checked={row.tick} disabled={busy} onChange={(e) => tick(e.target.checked)} /></label> : ticks && <span className="tick" />}
    <div>{s ? <b><a href={hrefOf(s)} onClick={closeDialog}>{name}</a></b> : <b>{name}</b>}
      <small role="status">{now ?? joined(shortPath(u.where), s?.control === "view" && `in ${appOf(s.held)}`, s?.status === "busy" && "working", s?.status === "needs-you" && "waits for you", s?.status === "idle" && u.idle && u.idle > 600 && `idle ${span(u.idle)}`)}</small>
      {note && !step && <small className="error">{note}</small>}{!step && <div className="track"><i style={{ width: `${(100 * u.mb) / most}%` }} /></div>}</div>
    {!step && <span className="size">{gb(u.mb)}{u.limitGb > 0 && <small>{`of ${u.limitGb} GB`}</small>}</span>}
    {!step && (s?.held || isOurs(u)) && !asked ? <button className="mini" type="button" aria-label={`${word}: ${name}`} disabled={busy} onClick={(e) => press(u, e.currentTarget.closest("li")!)}>{word}</button> : <span className="mini none" />}
    {!step && <Asked asks={asks} at={`s${u.pid}`} />}
  </li>;
}
const KINDS: Record<string, string> = { browser: "Test browser", server: "Dev server", test: "Tests", mcp: "MCP server", build: "Build" };
const kind = (cls: string) => KINDS[cls] ?? `${cls[0].toUpperCase()}${cls.slice(1)}`;
function Stacks({ of }: { of: Users["stacks"] }) {
  const own = of.filter((s) => s.owner !== "orphan");
  if (!own.length) return null;
  return <><h4>Tests and dev servers</h4><ul className="uses">{own.map((s) => <li key={`${s.where} ${s.cls} ${s.owner}`}><div><b>{kind(s.cls)}</b><small>{joined(s.where === "?" ? "folder not known" : s.where, s.ports.length > 0 && `port ${s.ports.join(", ")}`, s.owner === "human" ? "started by you" : "started by a session")}</small></div><span className="size">{gb(s.mb)}</span></li>)}</ul></>;
}
function Leftovers({ of, asks, load }: { of: Leftover[]; asks: Asks; load: () => Promise<void> }) {
  // One that is young, or that shares a folder with a session, is not chosen for you: something may still use it.
  const sure = (l: Leftover) => !l.near && l.age > 3600, [picked, setPicked] = useState<Record<number, boolean>>({}), isOn = (l: Leftover) => picked[l.pid] ?? sure(l), chosen = of.filter(isOn);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), asked = asks.now?.at === "left";
  if (!of.length) return null;
  const end = async () => { setBusy(true); setError(""); try { await call("/api/server/end", { pids: chosen.map((l) => l.pid) }); } catch (e) { setError(message(e)); } await load(); setBusy(false); };
  const ask = () => { if (!isSteady()) return; setOpen(true); asks.set({ at: "left", text: `End ${processes(chosen.length)}? This gives back about ${gb(sum(chosen))}.`, yes: `End ${chosen.length}`, fn: end }); };
  return <><h4>Left over</h4><Soft>The session or the terminal that started these is gone. They can go, unless you know that you still use one.</Soft>
    <details className="numbers" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>{`${processes(of.length)}, ${gb(sum(of))}`}</summary><ul className="uses">{of.map((l) => <li key={l.pid}><label><input type="checkbox" checked={isOn(l)} disabled={busy || asked} onChange={(e) => setPicked({ ...picked, [l.pid]: e.target.checked })} /><span><b>{kind(l.cls)}</b><small>{joined(l.where, `${span(l.age)} old`, l.near && "a session works in this folder")}</small><code>{l.args}</code></span></label><span className="size">{gb(l.mb)}</span></li>)}</ul></details>
    {error && <ErrorLine>{error}</ErrorLine>}
    <div className="line" tabIndex={-1}>{chosen.length > 0 && !asked && <button className="btn" type="button" disabled={busy} onClick={ask}>{busy ? "Ending…" : `End ${chosen.length} (${gb(sum(chosen))})`}</button>}<Asked asks={asks} at="left" /></div></>;
}

/* ---------- what fills the disk ---------- */
let measured: { at: number; places: Used[] } | null = null;
function Disk({ asks }: { asks: Asks }) {
  const [found, setFound] = useState(measured), [busy, setBusy] = useState(false), [note, setNote] = useState<{ id: string; text: string; bad?: true } | null>(null), empties = note?.text === "Emptying…";
  const keep = (places: Used[]) => setFound((measured = { at: Date.now(), places }));
  const measure = async () => { setBusy(true); setNote(null); await attempt(null, async () => keep((await call<{ places: Used[] }>(`/api/server/disk${found ? "?fresh=1" : ""}`)).places)); setBusy(false); };
  const empty = async ({ id }: Used) => { setNote({ id, text: "Emptying…" }); try { keep((await call<{ places: Used[] }>("/api/server/clean", { id })).places); setNote({ id, text: "Emptied" }); } catch (e) { setNote({ id, text: message(e), bad: true }); } };
  const ask = (p: Used) => { if (isSteady()) asks.set({ at: p.id, text: `Empty "${p.name}"? ${p.note}. ${p.mb ? `At most ${gb(p.mb)} comes back.` : ""}`, yes: "Empty it", fn: () => void empty(p) }); };
  return <><h4>What fills the disk</h4>
    {found && <ul className="uses">{found.places.map((p) => <li key={p.id} tabIndex={-1}><div><b>{p.name}</b><small>{p.note}</small>{note?.id === p.id && <small className={note.bad && "error"} role="status">{note.text}</small>}</div><span className="size">{p.mb === null ? "took too long" : gb(p.mb)}</span>{p.clean && asks.now?.at !== p.id ? <button className="mini" type="button" aria-label={`Empty: ${p.name}`} disabled={empties || busy} onClick={() => ask(p)}>Empty</button> : <span className="mini none" />}<Asked asks={asks} at={p.id} /></li>)}</ul>}
    <div className="line"><button className="btn" type="button" disabled={busy || empties} onClick={() => void measure()}>{busy ? "Measuring, up to 2 minutes…" : found ? "Measure again" : "Measure the big folders"}</button>{found && <small>{`Measured ${ago(found.at)}${ago(found.at) === "now" ? "" : " ago"}`}</small>}</div></>;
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
