import { nameOf, type PrLink } from "./prlinks.ts";
import type { Profile } from "./profile.ts";

/*
 * The to-do list of a profile: which rows it has, who has to act on each one, and in which order. No model reads anything for it.
 * Only rules are here, so the tests need no file and no other service. In the code it is the "agenda": "todo" is Claude's own task list in a session.
 */

/** What you typed yourself. */
export type Own = { id: string; text: string; at: number };
/** A pull request, as far as the list needs it. */
export type PrFact = { link: PrLink; title: string; url: string; author: string; /** You made it. */ mine: boolean; /** Somebody asks your review. */ asked: boolean; state: "open" | "draft" | "merged" | "closed"; review: "approved" | "changes" | "none"; conflict: boolean; /** All of its checks together. "none": nothing ran. */ checks: "good" | "bad" | "wait" | "none"; at: number; /** Its labels on GitHub. A label like "priority: high" or "P1" gives the row a priority. */ labels?: string[] };
export type IssueFact = { repo: string; number: number; title: string; url: string; at: number; labels?: string[] };
/** A ticket in Linear or Jira. `level`: 0 none, 1 low, 2 medium, 3 high, 4 urgent. `priority` is the word of the service. */
export type TicketFact = { id: string; title: string; url: string; status: string; group: "todo" | "doing" | "done" | "dropped"; level: number; priority: string; /** It is yours. Else you follow the ticket of `person`. */ mine: boolean; person: string; changed: number };
export type SessionFact = { id: string; codex?: boolean; profile: Profile; title: string; cwd: string; status: "needs-you" | "busy" | "idle" | "stopped"; /** It waits for your answer. */ asks: boolean; question: string; pulls: PrLink[]; /** The ticket it works on. "": none that Hwee knows. */ ticket: string; at: number };

export type Group = "move" | "wait" | "new";
/** Why a row is in its group. */
export type Step = "asks" | "review" | "failed" | "changes" | "conflict" | "ready" | "merged" | "ended" | "finished" | "urgent" | "works" | "running" | "waits" | "draft" | "theirs" | "paused" | "new";
export type Row = {
  /** The same on every device: "own:…", "pr:github:acme/shop#7", "issue:acme/shop#7", "ticket:ENG-12". */ key: string; kind: "own" | "pr" | "issue" | "ticket"; title: string;
  /** "#7" or "ENG-12". Empty for your own rows. */ ref: string; /** Its page on GitHub, Linear or Jira. */ url: string;
  group: Group; step: Step; /** The reason, written from what is true now. `lead` is its first words. */ lead: string; why: string;
  /** You put it first. */ first: boolean; level: number; priority: string;
  /** Where the priority comes from. "": it has none. */ from: "you" | "ticket" | "label" | "";
  /** A few words for its state, the same with every service and without one. */ state: string; /** The status of its ticket, in the words of the service. "": no ticket. */ status: string;
  /** The session that says most about it. `closed`: it is under Earlier, or older than the list. `more`: so many other sessions work on it too. A page from before 1.41 reads only this. */ session?: { id: string; profile: Profile; closed: boolean; more: number };
  /** Every session of the list that works on it, the open ones first, the newest first. A session is under one row at most. */ sessions?: { id: string; profile: Profile; closed: boolean }[];
  /** What Start puts before your message. */ say: string; /** The folder Start proposes. "": the usual one. */ folder: string; at: number;
};
export type Facts = { own: Own[]; prs: PrFact[]; issues: IssueFact[]; tickets: TicketFact[]; sessions: SessionFact[]; /** The keys you put first, the latest last. */ first: string[]; /** The session that Start made for a row, by key. */ links: Record<string, string>;
  /** The row where you put a session yourself, by the id of the session. "": under no row. It counts before everything else. */ hand?: Record<string, string>; /** The priority you gave a row yourself, by key: 0 none to 4 urgent. It counts before the one of the service. */ levels?: Record<string, number>; now: number };

export const keyOf = { own: (id: string) => `own:${id}`, pr: (l: PrLink) => `pr:${nameOf(l)}`, issue: (i: { repo: string; number: number }) => `issue:${i.repo}#${i.number}`, ticket: (id: string) => `ticket:${id}` };
/** The words for a priority: of Linear, of Jira with its own names, and of labels on GitHub such as "priority: high", "P1" or "sev-2". Another word counts as no level: the page shows it as it is. */
const LEVELS: [RegExp, number][] = [[/^(urgent|highest|critical|blocker|showstopper|emergency|asap|p0|sev0|sev1)$/, 4], [/^(high|major|important|p1|sev2)$/, 3], [/^(medium|normal|moderate|p2|sev3)$/, 2], [/^(low|lowest|minor|trivial|p3|p4|p5|sev4|sev5)$/, 1]];
/** "Priority: P1", "prio/high", "Sev 2", "severity: critical" and "1 - Critical" are read too. */
const plainOf = (word: string) => word.trim().toLowerCase().replace(/^(priority|prio|pri)\s*[:/=_ -]\s*/, "").replace(/^severity/, "sev").replace(/^(sev|p)\s*[-_:/ ]?\s*(\d)$/, "$1$2").replace(/^sev\s*[:/=_ -]\s*(?=[a-z])/, "").replace(/^\d\s*[-:.)]\s*(?=[a-z])/, "");
export const levelOf = (priority: string): number => { const word = plainOf(priority); return LEVELS.find(([form]) => form.test(word))?.[1] ?? 0; };
/** A label of GitHub counts only when it names a priority. "bug" or "low-hanging fruit" do not. */
const labelLevel = (labels: string[] = []): { level: number; word: string } => { const best = labels.map((l) => ({ level: levelOf(l), word: l })).filter((l) => l.level).sort((a, b) => b.level - a.level)[0]; return best ?? { level: 0, word: "" }; };
const WORDS = ["", "Low", "Medium", "High", "Urgent"];

const DAY = 86_400_000;
const days = (from: number, now: number) => { const n = Math.floor((now - from) / DAY); return n < 1 ? "today" : n === 1 ? "for 1 day" : `for ${n} days`; };
const GROUP: Record<Step, Group> = { asks: "move", review: "move", failed: "move", changes: "move", conflict: "move", ready: "move", merged: "move", ended: "move", finished: "move", urgent: "move", works: "wait", running: "wait", waits: "wait", draft: "wait", theirs: "wait", paused: "new", new: "new" };
/** The state of a row in a few words. They come from what Hwee knows itself: its sessions, its pull request, and the group of its ticket's status. So a status that a team named itself, or no service at all, gives the same words. */
const STATE: Record<Step, string> = { asks: "Claude asks", review: "Review asked", failed: "Checks failed", changes: "Changes asked", conflict: "Conflict", ready: "Ready to merge", merged: "Merged", ended: "Closed",
  finished: "Claude finished", urgent: "Up next", works: "Working", running: "Checks run", waits: "In review", draft: "Draft", theirs: "Someone else's", paused: "Paused", new: "Not started" };
/** The state in a few words. `first`: you put the row first, so one that nobody started is up next, as an urgent one is: under Your move it never says only "Not started". */
export const stateOf = (step: Step, ticket?: TicketFact, pr?: PrFact, first = false): string => (step === "new" && ticket?.group === "doing" ? "Started" : step === "new" && first ? STATE.urgent : step === "ended" && !ticket && pr?.state === "merged" ? "Merged" : STATE[step]);
/** How near a row is to its end: between two rows of the same priority, the nearer one is first. */
const NEAR: Record<Step, number> = { ready: 9, merged: 8, ended: 8, review: 7, waits: 6, running: 5, changes: 4, failed: 4, conflict: 4, draft: 3, finished: 2, works: 2, theirs: 1, paused: 1, urgent: 0, new: 0, asks: 0 };

type Said = { step: Step; lead: string; why: string };
/** The first rule that is true says it. Claude that waits for you comes before everything, because it blocks work that runs. */
/** `prio`: the priority that counts, yours or the one of the service. */
function say(kind: Row["kind"], pr: PrFact | undefined, ticket: TicketFact | undefined, session: SessionFact | undefined, known: boolean, now: number, prio: { level: number; word: string }): Said {
  const agent = session?.codex ? "Codex" : "Claude";
  const ref = pr ? `#${pr.link.number}` : "", open = pr?.state === "open" || pr?.state === "draft";
  if (session && session.status !== "stopped" && (session.status === "needs-you" || session.asks)) return { step: "asks", lead: `${agent} asks you`, why: session.question || "Its session waits for your answer" };
  if (session?.status === "busy") return { step: "works", lead: `${agent} works on it`, why: pr && open ? `${ref} is open` : "" };
  if (pr && open && pr.asked && !pr.mine) return { step: "review", lead: "Review asked", why: `${pr.author} asks your review of ${ref}` };
  if (pr?.state === "merged") {
    if (ticket && (ticket.group === "todo" || ticket.group === "doing")) return { step: "merged", lead: "Merged, ticket still open", why: `${ref} is merged, and ${ticket.id} is still ${ticket.status}` };
    if (kind === "own") return { step: "merged", lead: "Merged", why: `${ref} is merged. Remove this row when you are done` };
  }
  if (pr && open) {
    if (pr.checks === "bad") return { step: "failed", lead: "Checks failed", why: `${ref} cannot merge before they pass` };
    if (pr.review === "changes") return { step: "changes", lead: "Changes asked", why: `A reviewer wants changes in ${ref}` };
    if (pr.conflict) return { step: "conflict", lead: "Conflict", why: `${ref} does not fit on its base branch any more` };
    if (pr.state === "draft") return { step: "draft", lead: "Draft", why: `${ref} is not ready for a review yet` };
    if (pr.checks === "wait") return { step: "running", lead: "Checks run", why: pr.review === "approved" ? `${ref} is approved` : `${ref} waits for them and for a review` };
    if (pr.review === "approved") return { step: "ready", lead: "Ready to merge", why: pr.checks === "good" ? `${ref} is approved, all checks passed` : `${ref} is approved` };
    return { step: "waits", lead: "Waits for a review", why: pr.checks === "good" ? `${ref} is open, all checks passed` : `${ref} is open` };
  }
  // A row whose work ended stays while a session of it is open, so that the session is not alone.
  if (ticket && (ticket.group === "done" || ticket.group === "dropped")) return { step: "ended", lead: ticket.status ? `${ticket.id} is ${ticket.status}` : `${ticket.id} left your list`, why: "A session of it is still open" };
  if (kind === "pr" && pr && !open) return { step: "ended", lead: pr.state === "merged" ? "Merged" : "Closed", why: `${ref} is ${pr.state}, and a session of it is still open` };
  if (ticket && !ticket.mine) return { step: "theirs", lead: `${ticket.person || "Somebody else"} has it`, why: `${ticket.status}, no change ${days(ticket.changed, now)}` };
  if (session && session.status !== "stopped") return { step: "finished", lead: `${agent} finished`, why: "Read its answer in the session" };
  if (session || known) return { step: "paused", lead: "Paused", why: "Its session is under Earlier" };
  if (prio.level >= 3 && (ticket ? ticket.group === "todo" : kind !== "pr")) return { step: "urgent", lead: `${prio.word} priority, not started`, why: ticket?.status ?? "" };
  return { step: "new", lead: "", why: ticket ? (ticket.group === "doing" ? `${ticket.status}, no session yet` : ticket.status) : kind === "issue" ? "Assigned to you" : kind === "pr" ? `${ref} is closed` : "" };
}

/** An open pull request says more than one that ended, and a newer one more than an older one. */
const best = (all: PrFact[]): PrFact | undefined => [...all].sort((a, b) => Number(b.state === "open" || b.state === "draft") - Number(a.state === "open" || a.state === "draft") || Number(b.state === "merged") - Number(a.state === "merged") || b.at - a.at)[0];
const line = (text: string) => text.split("\n")[0].trim().slice(0, 200);

/** How much a session has to say about its row: one that asks you says most. */
const rank = (s: SessionFact) => (s.status === "stopped" ? 0 : s.status === "needs-you" || s.asks ? 3 : s.status === "busy" ? 2 : 1);

/** Every row, in the order of the list: your move, waiting, not started. Each session is under one row at most: where you put it, else the row that Start made it for, else the ticket or the pull request it names. */
export function rowsOf({ own, prs, issues, tickets, sessions, first, links, hand = {}, levels = {}, now }: Facts): Row[] {
  const byPr = new Map(prs.map((p) => [nameOf(p.link), p])), rows: Row[] = [];
  const newest = (of: SessionFact[]) => [...of].sort((a, b) => Number(b.status !== "stopped") - Number(a.status !== "stopped") || b.at - a.at);
  const folderOf = (repo: string) => newest(sessions.filter((s) => !s.cwd.includes("/worktrees/") && s.pulls.some((l) => l.repo === repo)))[0]?.cwd ?? "";
  const isOpen = (pr: PrFact) => pr.state === "open" || pr.state === "draft", shows = (pr: PrFact) => isOpen(pr) && (pr.mine || pr.asked);
  const ended = (t: TicketFact) => t.group === "done" || t.group === "dropped";

  type Base = Pick<Row, "key" | "kind" | "title" | "ref" | "url" | "say" | "at"> & { folder?: string; ticket?: TicketFact; pr?: PrFact; labels?: string[] };
  const bases = new Map<string, Base>();
  for (const item of own) bases.set(keyOf.own(item.id), { key: keyOf.own(item.id), kind: "own", title: line(item.text), ref: "", url: "", say: item.text, folder: "", at: item.at });
  for (const t of tickets) bases.set(keyOf.ticket(t.id), { key: keyOf.ticket(t.id), kind: "ticket", title: t.title, ref: t.id, url: t.url, say: `${t.id}: ${t.title}\n${t.url}`, at: t.changed, ticket: t });
  for (const i of issues) bases.set(keyOf.issue(i), { key: keyOf.issue(i), kind: "issue", title: i.title, ref: `#${i.number}`, url: i.url, say: `Issue: ${i.title}\n${i.url}`, folder: folderOf(i.repo), at: i.at, labels: i.labels });
  const isRow = (key: string) => bases.has(key) || (key.startsWith("pr:") && byPr.has(key.slice(3)));

  // Where each session goes. A place whose row is not here now (Linear does not answer, or you removed the row) is passed over, and kept.
  const at = new Map<string, string>();
  for (const s of sessions) if (Object.hasOwn(hand, s.id) && (hand[s.id] === "" || isRow(hand[s.id]))) at.set(s.id, hand[s.id]);
  for (const [key, id] of Object.entries(links)) if (!at.has(id) && isRow(key)) at.set(id, key);
  for (const s of sessions) if (!at.has(s.id) && s.ticket && bases.has(keyOf.ticket(s.ticket))) at.set(s.id, keyOf.ticket(s.ticket));
  const under = (key: string) => sessions.filter((s) => at.get(s.id) === key);
  // The pull request of a row is the one its sessions name. A pull request that a row shows has no row of its own.
  const pullsOf = (all: SessionFact[]) => best(all.flatMap((s) => s.pulls).map((l) => byPr.get(nameOf(l))).filter((p) => p !== undefined));
  const taken = new Map<string, string>();
  for (const base of bases.values()) { base.pr = pullsOf(under(base.key)); if (base.pr && !taken.has(nameOf(base.pr.link))) taken.set(nameOf(base.pr.link), base.key); }
  for (const [id, key] of at) if (key.startsWith("pr:") && taken.has(key.slice(3))) at.set(id, taken.get(key.slice(3))!);
  for (const s of sessions) {
    if (at.has(s.id)) continue;
    const name = s.pulls.map(nameOf).find((n) => taken.has(n) || (byPr.has(n) && shows(byPr.get(n)!)));
    if (name) at.set(s.id, taken.get(name) ?? `pr:${name}`);
  }

  const add = (base: Base) => {
    const { ticket, pr, folder, labels, ...row } = base, all = newest(under(base.key)), [lead] = [...all].sort((a, b) => rank(b) - rank(a));
    // Yours first, then the ticket's, then a label of the pull request or the issue.
    const label = labelLevel(pr?.labels ?? labels), yours = Object.hasOwn(levels, base.key) ? Math.min(4, Math.max(0, Math.round(levels[base.key]))) : -1;
    const prio = yours >= 0 ? { level: yours, word: WORDS[yours], from: "you" as const } : ticket?.priority ? { level: ticket.level, word: ticket.priority, from: "ticket" as const }
      : label.level ? { ...label, from: "label" as const } : { level: 0, word: "", from: "" as const };
    // A session that the list no longer has is still the one of its row, when you did not put it elsewhere: no second Start.
    const start = Object.hasOwn(links, base.key) ? links[base.key] : "", id = lead?.id ?? (start && at.get(start) === base.key ? start : "");
    const said = say(row.kind, pr, ticket, lead, Boolean(id), now, prio), pinned = first.includes(row.key);
    const state = lead?.codex && said.step === "asks" ? "Codex asks" : lead?.codex && said.step === "finished" ? "Codex finished" : stateOf(said.step, ticket, pr, pinned);
    rows.push({ ...row, ...said, folder: folder ?? (pr ? folderOf(pr.link.repo) : ""), group: pinned ? "move" : GROUP[said.step], first: pinned, level: prio.level, priority: prio.word, from: prio.from, state, status: ticket?.status ?? "",
      ...(id && { session: { id, profile: lead?.profile ?? "", closed: !lead || lead.status === "stopped", more: Math.max(0, all.length - 1) } }),
      ...(all.length > 0 && { sessions: all.map((s) => ({ id: s.id, profile: s.profile, closed: s.status === "stopped" })) }) });
  };
  const alive = (key: string) => under(key).some((s) => s.status !== "stopped");
  for (const base of bases.values()) if (!base.ticket || !ended(base.ticket) || alive(base.key)) add(base);
  for (const pr of prs) {
    const name = nameOf(pr.link), key = keyOf.pr(pr.link);
    if (taken.has(name) || !(shows(pr) || alive(key))) continue;
    add({ key, kind: "pr", title: pr.title, ref: `#${pr.link.number}`, url: pr.url, say: `${pr.asked && !pr.mine ? "Review this pull request" : "Pull request"}: ${pr.title}\n${pr.url}`, folder: folderOf(pr.link.repo), at: pr.at, pr });
  }
  const order: Group[] = ["move", "wait", "new"], pin = (r: Row) => first.indexOf(r.key);
  return rows.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || Number(b.first) - Number(a.first) || (a.first ? pin(a) - pin(b) : 0) || b.level - a.level
    || Number(b.step === "asks") - Number(a.step === "asks") || NEAR[b.step] - NEAR[a.step] || b.at - a.at || a.key.localeCompare(b.key));
}
