import type { ReactNode } from "react";
import { store } from "./lib.ts";
import { get, set, useApp, type State } from "./state.ts";
import { useMedia } from "./ui.tsx";

/*
 * Two hints for somebody who is new here, each at the moment it is needed: before the first session, and at the first request of Claude.
 * Not a tour: people click that away, and later do not know it any more. The rest is in Settings, Help.
 */
export type Lang = "vi" | "en";
export const setLang = (lang: Lang) => { store.set("helplang", lang); set({ lang }); };

const STEPS = "firststeps";
/** Nobody started a session here yet: not on this device, and none is open that another one started. */
export const isNew = (s: State) => s.steps === "start" && !s.sessions.some((x) => x.control === "full");
const to = (steps: State["steps"]) => { if (get().steps === steps) return; store.set(STEPS, steps || "no"); set({ steps }); };
/** `wasNew`: from before the session was there. */
export const startedOne = (wasNew: boolean) => { if (get().steps === "start") to(wasNew ? "ask" : ""); };
export const answeredOne = () => { if (get().steps === "ask") to(""); };

const START: Record<Lang, { title: string; steps: ReactNode[]; known: string; more: string }> = {
  en: { title: "New to Hwee? Start here", steps: ["In the box at the bottom, choose the folder of your project.", "Write what Claude should do, and press Enter.", <>When Claude needs you, the session is at the top, under <b>Needs you</b>.</>], known: "I know this", more: "Open the guide" },
  vi: { title: "Mới dùng Hwee? Bắt đầu từ đây", steps: ["Ở ô nhập phía dưới, chọn thư mục dự án của bạn.", "Viết việc bạn muốn Claude làm, rồi nhấn Enter.", <>Khi Claude cần bạn, phiên đó nằm trên cùng, trong nhóm <b>Needs you</b>.</>], known: "Tôi biết rồi", more: "Mở hướng dẫn" },
};
/** Only on a computer: Hwee is set up there, and a phone comes later. */
export function StartHint() {
  const wide = useMedia("(min-width: 801px)"), shown = useApp((s) => isNew(s) && s.listLoaded && !s.login && !s.offer && !s.view && !s.setPage), lang = useApp((s) => s.lang), { title, steps, known, more } = START[lang], other: Lang = lang === "vi" ? "en" : "vi";
  return shown && wide && <section id="starthint" className="newer" lang={lang} aria-labelledby="starthint-title"><h4 id="starthint-title">{title}</h4>
    <ol>{steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
    <div className="actions"><button className="btn" type="button" lang={other} onClick={() => setLang(other)}>{other === "vi" ? "Tiếng Việt" : "English"}</button><button className="btn" type="button" onClick={() => to("")}>{known}</button><a className="btn primary" href="#/settings/help">{more}</a></div></section>;
}

/** `allow`: what the button is called there. */
export function AskHint({ allow }: { allow: "Allow" | "Allow once" }) {
  const lang = useApp((s) => s.lang), shown = useApp((s) => s.steps === "ask");
  return shown && <div className="askhint" lang={lang}>{lang === "vi"
    ? <>Claude đang chờ bạn. Hãy đọc yêu cầu trước. <b>{allow}</b>: cho phép lần này. <b>Deny</b>: không cho phép. Chưa chắc? Bấm <b>Deny</b>, rồi hỏi Claude việc này làm gì.</>
    : <>Claude waits for you. Read the request first. <b>{allow}</b>: it may do this one time. <b>Deny</b>: it does not do it. Not sure? Press <b>Deny</b>, then ask Claude what this does.</>}</div>;
}
