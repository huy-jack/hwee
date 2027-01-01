import { saveSetting } from "./api.ts";
import { Icon } from "./icons.tsx";
import { useApp, type State } from "./state.ts";
import { Choice } from "./ui.tsx";

/* Keep awake, in the settings: one switch, and under it what is true now. You often read this on a phone, so it never says "this computer". */
type Now = { level: "" | "warn"; sign: string; title: string; text: string };
/** What is true, and not only what you chose. The switch moves at once, so for a moment the server does not know it yet. */
export function awakeOf({ settings, awake }: Pick<State, "settings" | "awake">): Now {
  if (!settings.awake) return { level: "", sign: "todo", title: "Off", text: "The computer can go to sleep. Then Claude stops, and your phone cannot open Hwee." };
  switch (awake?.state) {
    case "on": return awake.partly ? { level: "warn", sign: "alert", title: "Awake, but check one thing", text: "Hwee could stop only the sleep timer of Linux itself. Does the computer have a desktop? Then turn off automatic suspend in its power settings too." }
      : { level: "", sign: "yes", title: "Awake", text: "The computer does not go to sleep by itself. You can leave it alone." };
    case "battery": return { level: "warn", sign: "alert", title: "Plug the computer in", text: "It runs on its battery now, so it can go to sleep. With power, Hwee keeps it awake again by itself." };
    case "failed": return { level: "warn", sign: "alert", title: "It does not work now", text: `${awake.why} The computer can go to sleep. Hwee tries again by itself.` };
    default: return { level: "", sign: "wait", title: "Turning on…", text: "This takes a few seconds." };
  }
}
export function KeepAwake() {
  const on = useApp((s) => s.settings.awake), awake = useApp((s) => s.awake), native = useApp((s) => s.windows !== ""), system = awake?.system, now = awakeOf({ settings: useApp((s) => s.settings), awake });
  return <>
    <div className="choices set"><Choice sign="awake" label="Keep the computer awake" note="The one that runs Hwee. Claude then goes on working, and your phone can open Hwee while you are away." name="Keep the computer awake" on={on} fn={() => void saveSetting("awake", !on)} /></div>
    <div className={`awake ${now.sign === "yes" ? "on" : now.level}`} role="status"><Icon name={now.sign} /><p><b>{now.title}</b><small>{now.text}</small></p></div>
    <h3>Good to know</h3>
    <ul className="facts">
      <li>Turn it on before you leave. Hwee cannot wake a computer that sleeps already.</li>
      <li>{system === "linux" && awake?.state === "on" && !awake.partly ? "Closing the lid can still put the computer to sleep. If you choose Suspend, Linux can refuse it while the switch is on." : "Closing the lid, or choosing Sleep, still puts the computer to sleep."}</li>
      <li>It works while the computer is plugged in. The screen can still turn off.</li>
      {system === "windows" && !native && <li>Keep one WSL window open. Without one, WSL ends after some time, and Hwee with it.</li>}
      {(system === "mac" || native) && <li>Keep the terminal window with hwee start open.</li>}
    </ul>
  </>;
}
