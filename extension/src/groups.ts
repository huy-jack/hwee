/*
 * One group of tabs for each session, with its name. Made from tabGroupManager.ts of Playwright's extension.
 * Copyright (c) Microsoft Corporation. Licensed under the Apache License, Version 2.0. Changed by Hwee, see NOTICE.txt.
 */
const COLOURS = ["green", "blue", "purple", "orange", "pink", "cyan", "yellow", "red"] as const, LEFT = "grey";
/** By the name that Hwee uses for a session, not by the title: two sessions can have the same title. In the memory of Chrome, so it is found again after a break. */
type Mine = { group: number; tabs: number[] };
let mine: Record<string, Mine> = {};
export const ready: Promise<void> = chrome.storage.session.get("groups").then(async ({ groups }) => { mine = (groups as typeof mine | undefined) ?? {}; await Promise.all(Object.values(mine).map((m) => colour(m.group, LEFT))); });
const keep = () => chrome.storage.session.set({ groups: mine });

let line: Promise<unknown> = Promise.resolve();
/** One change at a time, so two first tabs do not make two groups. */
function change<T>(what: () => Promise<T>): Promise<T> { const next = line.then(() => patient(what)); line = next.catch(() => {}); return next; }
/** Chrome refuses while you drag a tab. */
async function patient<T>(what: () => Promise<T>): Promise<T> {
  for (const wait of [100, 200, 400, 800]) try { return await what(); } catch (e) { if (!(e as Error).message?.includes("dragging a tab")) throw e; await new Promise((r) => setTimeout(r, wait)); }
  return what();
}
const colour = (group: number, color: string, title?: string) => change(() => chrome.tabGroups.update(group, { color: color as `${chrome.tabGroups.Color}`, ...(title !== undefined && { title }) })).catch(() => {});
async function free(): Promise<string> { const used = new Set((await chrome.tabGroups.query({})).map((g) => g.color as string)); return COLOURS.find((c) => !used.has(c)) ?? COLOURS[0]; }

export async function add(key: string, title: string, tab: number): Promise<void> {
  let fresh = false;
  await change(async () => {
    const old = mine[key]?.group, there = old !== undefined && await chrome.tabGroups.get(old).then(() => true, () => false);
    const group = await chrome.tabs.group(there ? { groupId: old, tabIds: [tab] } : { tabIds: [tab], createProperties: { windowId: (await chrome.tabs.get(tab)).windowId } });
    fresh = !there;
    mine[key] = { group, tabs: [...new Set([...(there ? mine[key].tabs : []), tab])] };
  }).catch(() => {}); // a popup window cannot be in a group
  if (fresh && mine[key]) await colour(mine[key].group, await free(), title);
  await keep();
}
/** The tabs that this session had before a break, and that are still in its group. A tab that you moved in is not one of them. */
export async function before(key: string, title: string): Promise<chrome.tabs.Tab[]> {
  const was = mine[key];
  if (!was) return [];
  const all = (await Promise.all(was.tabs.map((id) => chrome.tabs.get(id).catch(() => null)))).filter((t) => t !== null && t.groupId === was.group) as chrome.tabs.Tab[];
  if (all.length) await colour(was.group, await free(), title);
  return all;
}
/** Null when it is in no group of ours. */
export const groupOf = (key: string): number | null => mine[key]?.group ?? null;
export const settled = (): Promise<unknown> => line;
/** `forget`: the access ended, so the next one starts with tabs of its own. */
export async function leave(key: string, forget: boolean): Promise<void> {
  const was = mine[key];
  if (!was) return;
  if (forget) { delete mine[key]; await keep(); }
  await colour(was.group, LEFT);
}
export async function forgetAll(): Promise<void> { mine = {}; await keep(); }
