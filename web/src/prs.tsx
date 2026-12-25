import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { call, message } from "./api.ts";
import { GitDiff } from "./files.tsx";
import { Icon } from "./icons.tsx";
import { $, ago, joined, plural } from "./lib.ts";
import { Markdown } from "./markdown.tsx";
import { go } from "./route.ts";
import { get, isCurrent, newKey, pullsOf, setView } from "./state.ts";
import { languageOf } from "./syntax.ts";
import { FileTree } from "./tree.tsx";
import type { Check, Platform, Pr, PrFile } from "./types.ts";
import { closeDialog, ErrorLine, panel, Small, Soft } from "./ui.tsx";

/* Pull requests of GitHub and of Bitbucket, in one look. Only some words are different: each platform has its own. */
const NAME: Record<Platform, string> = { github: "GitHub", bitbucket: "Bitbucket" }, PR_STATE = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" }, PR_SAID = { comment: "commented", approved: "approved these changes", changes: "requested changes", reviewed: "reviewed" };
export const before = (t: number) => (ago(t) === "now" ? "just now" : `${ago(t)} ago`);
const took = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
export const stateOf = (p: Pr) => (p.state === "closed" && p.on === "bitbucket" ? "Declined" : PR_STATE[p.state]);
/** GitHub knows how many approvals it wants. Bitbucket says only who approved. */
const noReview = (p: Pr) => (p.on === "github" ? "Review required" : "No approval yet");
const keyOf = (p: Pr) => `${p.on} ${p.repo} ${p.number}`;
export const toLinks = () => { closeDialog(); go("#/settings/tickets"); };
const Connect = ({ p }: { p: Pr }) => p.connect && <div className="actions tokeys"><button className="btn primary" type="button" onClick={toLinks}>{`Connect ${NAME[p.on]}`}</button></div>;
const isLive = (p: Pr) => p.state === "open" || p.state === "draft";
type MarkKind = Check["state"] | "off";
export const checksOf = (p: Pr) => { const n = (k: Check["state"]) => p.checks.filter((c) => c.state === k).length; return { bad: n("bad"), wait: n("wait"), good: n("good"), skip: n("skip"), mark: n("bad") ? "bad" : n("wait") ? "wait" : "good" } as const; };
export const Mark = ({ kind }: { kind: MarkKind }) => <i className={`mark ${kind}`}><Icon name={{ good: "yes", bad: "no", wait: "wait", skip: "skip", off: "eye" }[kind]} /></i>;
const StateMark = ({ p }: { p: Pr }) => <i className={`mark is-${p.state}`}><Icon name={p.state === "merged" ? "merge" : "pull"} /></i>;
export const Outside = (props: React.ComponentProps<"a">) => <a target="_blank" rel="noopener noreferrer" {...props} />;

type Tab = "talk" | "commits" | "checks" | "files";
type Loaded = { key: number; prs: Pr[]; more: number };
export const prsPanel = () => void panel("Pull requests", <Prs />, { kind: "pull", doc: true });
function Prs() {
  const [v] = useState(() => get().view!), [loaded, setLoaded] = useState<Loaded | null>(null), [error, setError] = useState(""), [checking, setChecking] = useState(false);
  const [want, setWant] = useState(""), [tab, setTab] = useState<Tab>("talk"), top = useRef<HTMLDivElement>(null);
  const load = async (fresh: boolean) => {
    setChecking(fresh);
    try {
      const r = await call<{ prs: Pr[]; more: number }>(`/api/sessions/${v.id}/prs?profile=${v.session!.profile}${fresh ? "&fresh=1" : ""}`);
      if (!isCurrent(v)) return;
      setView({ prs: r.prs });
      setLoaded({ key: newKey(), more: r.more, prs: r.prs.toSorted((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.number - a.number) });
    } catch (e) { setError(message(e)); }
    setChecking(false);
  };
  useEffect(() => void load(false), []);
  useLayoutEffect(() => { const s = top.current?.closest(".panel"); if (s) s.scrollTop = 0; }, [loaded?.key, want]);
  if (error) return <ErrorLine>{error}</ErrorLine>;
  if (!loaded) return <Soft>{`Asking ${[...new Set(pullsOf(v).map((p) => NAME[p.on]))].join(" and ") || "for the pull requests"}…`}</Soft>;
  const { prs, more, key } = loaded, one = prs.length === 1 ? prs[0] : prs.find((p) => keyOf(p) === want);
  const again = checking ? <button className="copy" type="button" disabled>Checking…</button> : <Small label="Check again" sign="reload" onClick={() => load(true)} />;
  if (!one) return <><div className="dochead" ref={top}><small>{prs.length > 0 && `${prs.filter(isLive).length} open · ${prs.filter((p) => !isLive(p)).length} closed`}</small><span>{again}</span></div><List prs={prs} more={more} open={setWant} /></>;
  return <>
    <div className="dochead" ref={top}>{prs.length > 1 ? <Small label="All pull requests" sign="back" onClick={() => { setWant(""); setTab("talk"); }} /> : <small>{one.repo}</small>}<span>{again}<Outside className="copy" href={one.url}><Icon name="out" />{`Open on ${NAME[one.on]}`}</Outside></span></div>
    <One key={`${key} ${keyOf(one)}`} p={one} tab={tab} setTab={setTab} />
  </>;
}
function List({ prs, more, open }: { prs: Pr[]; more: number; open: (key: string) => void }) {
  // Two places can have the same number: then each line says where it is.
  const has = (of: (p: Pr) => string) => new Set(prs.map(of)).size > 1, where = (p: Pr) => joined(has((x) => x.on) && NAME[p.on], (has((x) => x.on) || has((x) => x.repo)) && p.repo);
  const line = (p: Pr) => p.error ? joined(where(p), p.error) : joined(where(p), `#${p.number} ${p.state === "merged" ? `by ${p.author} was merged ${before(p.ended)}` : p.state === "closed" ? `by ${p.author} was ${stateOf(p).toLowerCase()} ${before(p.ended)}` : `opened ${before(p.made)} by ${p.author}`}`, { approved: "Approved", changes: "Changes requested", none: p.state === "open" && noReview(p) }[p.review]);
  return <>{prs.length > 0 ? <ul className="prlist">{prs.map((p) => <li key={keyOf(p)}><button type="button" onClick={() => open(keyOf(p))}><StateMark p={p} /><span>
    <b>{p.title.replace(/\S+$/, "")}<span className="last">{p.title.match(/\S+$/)?.[0]}{p.checks.length > 0 && !p.error && <Mark kind={checksOf(p).mark} />}</span></b><small>{line(p)}</small></span></button></li>)}</ul> : <Soft>This session has no pull request.</Soft>}
    {more > 0 && <Soft>{`${more} older ones are not shown.`}</Soft>}</>;
}
function One({ p, tab, setTab }: { p: Pr; tab: Tab; setTab: (tab: Tab) => void }) {
  const tabs = useRef<HTMLDivElement>(null), out = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { $('[aria-selected="true"]', tabs.current ?? document.createElement("i"))?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [tab]);
  if (p.error) return <><h2 className="prtitle">{p.title}</h2><ErrorLine>{p.error}</ErrorLine><Connect p={p} /></>;
  const into = <>{` ${plural(p.commits.length, "commit")} into `}<code>{p.base}</code> from <code>{p.head}</code></>;
  const TABS: [Tab, string, number | null][] = [["talk", "Conversation", p.talk.length], ["commits", "Commits", p.commits.length], ["checks", "Checks", p.unread && !p.checks.length ? null /* not known is not 0 */ : p.checks.length], ["files", "Files", p.files]];
  return <>
    {p.old && <ErrorLine>{`${p.old.why} This is from ${before(p.old.at)}.`}</ErrorLine>}<Connect p={p} />
    <h2 className="prtitle">{p.title} <span>{`#${p.number}`}</span></h2>
    <p className="prline"><span className={`badge ${p.state}`}><Icon name={p.state === "merged" ? "merge" : "pull"} />{stateOf(p)}</span>
      <span>{p.state === "merged" ? <><b>{p.endedBy || p.author}</b> merged{into}{` ${before(p.ended)}`}</> : <><b>{p.author}</b>{p.state === "closed" ? " wanted to merge" : " wants to merge"}{into}</>}</span></p>
    {isLive(p) && <Brief p={p} show={() => { flushSync(() => setTab("talk")); $(".prbox", out.current!)!.scrollIntoView({ block: "center" }); }} />}
    <div className="prtabs" role="tablist" ref={tabs}>{TABS.map(([key, name, n]) => <button key={key} type="button" role="tab" aria-selected={key === tab} onClick={() => setTab(key)}>{name}{n !== null && <small>{n}</small>}</button>)}</div>
    <div ref={out}>{tab === "talk" ? <Talk p={p} /> : tab === "commits" ? <Commits p={p} /> : tab === "files" ? <Files p={p} /> : p.checks.length ? <div className="prbox"><Checks p={p} /></div> : <Soft>{p.unread ? `${NAME[p.on]} does not say what ran for this pull request.` : "No checks ran for this pull request."}</Soft>}</div>
  </>;
}
/** Review, checks and conflicts in one line. A tap goes to the details. */
function Brief({ p, show }: { p: Pr; show: () => void }) {
  const c = checksOf(p), part = (kind: MarkKind, text: string) => <span><Mark kind={kind} />{text}</span>;
  return <button className="prsum" type="button" title="Show the details" onClick={show}>{{ approved: part("good", "Approved"), changes: part("bad", "Changes requested"), none: part("off", noReview(p)) }[p.review]}
    {p.checks.length > 0 && part(c.mark, c.bad ? `${c.bad} failing` : c.wait ? `${c.wait} running` : `${plural(c.good, "check")} passed`)}{p.conflict === "yes" && part("bad", "Conflicts")}{p.tasks ? part("off", plural(p.tasks, "open task")) : null}</button>;
}
const Commits = ({ p }: { p: Pr }) => <ul className="prbox">{p.commits.map((c) => <li key={c.id}><div><Outside href={c.url}><b>{c.title}</b></Outside><small>{`${c.who} committed ${before(c.at)}`}</small></div><code>{c.id}</code></li>)}</ul>;
const CHECK_SAID: Record<Check["state"], (s: number) => string> = { good: (s) => (s ? `Successful in ${took(s)}` : "Successful"), bad: (s) => (s ? `Failing after ${took(s)}` : "Failing"), wait: () => "In progress", skip: () => "Skipped" };
const Checks = ({ p }: { p: Pr }) => <ul className="prchecks">{(["bad", "wait", "good", "skip"] as const).flatMap((k) => p.checks.filter((c) => c.state === k)).map((c, i) => <li key={i}><Mark kind={c.state} /><span>{c.url ? <Outside href={c.url}>{c.name}</Outside> : c.name} <small>{CHECK_SAID[c.state](c.seconds)}</small></span></li>)}</ul>;
function Talk({ p }: { p: Pr }) {
  return <><Comment who={p.author} at={p.made} said="opened this" text={p.text || "No description provided."} />{p.talk.map((t, i) => <Comment key={i} who={t.who} at={t.at} said={PR_SAID[t.kind]} text={t.text} kind={t.kind} />)}<Merge p={p} /></>;
}
export function Comment({ who, at, said, text, kind = "comment" }: { who: string; at: number; said: string; text: string; kind?: Pr["talk"][number]["kind"] }) {
  return <section className={kind === "comment" ? "prcomment" : `prcomment ${kind}`}><header>{kind !== "comment" && <Mark kind={({ approved: "good", changes: "bad", reviewed: "off" } as const)[kind]} />}<span><b>{who}</b>{` ${said} ${before(at)}`}</span></header>{text.trim() && <Markdown text={text} base={null} />}</section>;
}
const Fact = ({ mark, name, more }: { mark: ReactNode; name: string; more: string }) => <div className="fact">{mark}<div><b>{name}</b><small>{more}</small></div></div>;
/** What the platform shows above its merge button. There is no button here: a merge changes production. */
function Merge({ p }: { p: Pr }) {
  if (!isLive(p)) return <div className={`prbox end ${p.state}`}><Fact mark={<StateMark p={p} />} name={p.state === "merged" ? "Pull request successfully merged and closed" : p.on === "bitbucket" ? "Declined, and not merged" : "Closed with unmerged commits"} more={before(p.ended)} /></div>;
  const c = checksOf(p), who = (kind: string) => p.reviewers.filter((r) => r.kind === kind).map((r) => r.who).join(", "), some = (n: number, word: string) => n > 0 && `${n} ${word}`;
  const fact = (kind: MarkKind, name: string, more: string) => <Fact mark={<Mark kind={kind} />} name={name} more={more} />;
  const checks = p.checks.length ? fact(c.mark, c.bad ? "Some checks were not successful" : c.wait ? "Some checks haven't completed yet" : "All checks have passed", [some(c.bad, "failing"), some(c.wait, "in progress"), some(c.skip, "skipped"), some(c.good, c.good === 1 ? "successful check" : "successful checks")].filter(Boolean).join(", ")) : p.unread ? fact("skip", "Checks not known", `${NAME[p.on]} does not say what ran for the last commit`) : fact("skip", "No checks", "Nothing ran for the last commit");
  return <div className="prbox">
    {{ approved: () => fact("good", "Changes approved", `Approved by ${who("approved") || "a reviewer"}`), changes: () => fact("bad", "Changes requested", `${who("changes") || "A reviewer"} asked for changes`), none: () => fact("off", noReview(p), "No one has approved this pull request yet") }[p.review]()}
    {p.checks.length ? <details open={c.bad > 0}><summary>{checks}<Icon name="down" /></summary><Checks p={p} /></details> : checks}
    {{ no: () => fact("good", "No conflicts with base branch", p.state === "draft" ? "This pull request is still a draft" : "Merging can be performed automatically"), yes: () => fact("bad", "This branch has conflicts that must be resolved", `With ${p.base}`), unknown: () => fact("wait", "Checking for conflicts", `${NAME[p.on]} has no answer yet. Check again in a few seconds`) }[p.conflict]()}
    {p.tasks ? fact("off", plural(p.tasks, "open task"), `Somebody asked for ${p.tasks === 1 ? "it" : "them"} in this pull request`) : null}
  </div>;
}
/** The lines are there at once. Their colours wait for the whole file, which only GitHub gives. Those of Bitbucket come from the lines alone. */
function FileLines({ p, c, text }: { p: Pr; c: PrFile; text: string }) {
  const [file, setFile] = useState<string | null | undefined>(c.blob && languageOf(c.path) ? undefined : null), files = useMemo(() => (file ? [{ lines: text.split("\n").length, file }] : undefined), [text, file]);
  useEffect(() => {
    if (file !== undefined) return;
    let on = true;
    call<{ file: string | null }>(`/api/pr/file?${new URLSearchParams({ repo: p.repo, number: String(p.number), blob: c.blob! })}`).then((r) => { if (on) setFile(r.file); }, () => { if (on) setFile(null); });
    return () => { on = false; };
  }, []);
  return <GitDiff text={text} path={file === undefined ? "" : c.path} files={files} />;
}
function Files({ p }: { p: Pr }) {
  const [v] = useState(() => get().view!), [files, setFiles] = useState<PrFile[] | null>(null), [error, setError] = useState(""), count = p.files ?? files?.length ?? 0, sum = (key: "plus" | "minus") => (p.files === null ? (files ?? []).reduce((n, f) => n + f[key], 0) : p[key]);
  useEffect(() => { call<{ files: PrFile[] }>(`/api/pr/files?${new URLSearchParams({ profile: v.session!.profile, on: p.on, repo: p.repo, number: String(p.number) })}`).then((r) => setFiles(r.files), (e) => setError(message(e))); }, []);
  return <div>{error ? <ErrorLine>{error}</ErrorLine> : !files ? <Soft>Loading…</Soft> : <>
    <p className="soft">{`${plural(count, "file")} changed · `}<ins>{`+${sum("plus")}`}</ins> <del>{`−${sum("minus")}`}</del></p>
    {files.length > 0 && <FileTree files={files} lines={(c) => (c.text ? <FileLines p={p} c={c} text={c.text} /> : <Soft>{c.kind === "renamed" ? "Only the name changed." : `${NAME[p.on]} shows no lines for this file: it is not text, or the change is too large.`}</Soft>)} />}
    {count > files.length && <Soft>{`${count - files.length} more files are not listed.`}</Soft>}</>}</div>;
}
