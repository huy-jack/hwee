import { dirname } from "node:path";

/** The systemd files of an installed copy. `app` is a link to the version that runs, so an update changes the link and not these files. */
export type Install = { app: string; node: string; path: string; dir: string; host: string; port: number };
export const NAME = "hwee";
export const PAGE = `${NAME}.service`, SESSIONS = `${NAME}-sessions.service`, TERMINALS = `${NAME}-terminals.service`, RECORDER = `${NAME}-record.service`, SLICE = "dashboard.slice";
/** systemd reads "%" and "\" in a value, and a space ends it. */
const quote = (v: string) => `"${v.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;

export function units(o: Install): Record<string, string> {
  // Yours comes first: the sessions keep the version of Node.js that you work with.
  const path = [...o.path.split(":"), dirname(o.node)].filter((d, i, all) => d.startsWith("/") && all.indexOf(d) === i).join(":");
  const service = (file: string, more: string[]) => ["[Service]", `ExecStart=${quote(o.node)} ${quote(`${o.app}/${file}`)}`, `Environment=${quote(`DASHBOARD_PORT=${o.port}`)}`, `Environment=${quote(`DASHBOARD_UNIT=${NAME}`)}`, `Environment=${quote(`PATH=${path}`)}`, ...more,
    "# API keys for a profile that uses them. The file does not have to be there.", `EnvironmentFile=-${o.dir.replaceAll("%", "%%")}/env`, "Restart=always", "RestartSec=5", "# One command that runs out of memory must not end every other session.", "OOMPolicy=continue", "# When the whole computer has no memory left, Linux ends sessions (300) before this.", "OOMScoreAdjust=100"];
  return {
    [SESSIONS]: ["[Unit]", `# ${PAGE} starts this one, so it needs no [Install] part.`, "Description=Hwee, the open Claude sessions (a restart stops them)", "StartLimitIntervalSec=0", "", ...service("host.js", []), ""].join("\n"),
    [TERMINALS]: ["[Unit]", `# ${PAGE} starts this one too. An update never restarts it: the version that runs ends by itself after your last terminal.`, "Description=Hwee, your open terminals (a restart closes them)", "StartLimitIntervalSec=0", "",
      ...service("terminals.js", ["# A version from before the terminals does not have the file. Then this service stays off. ConditionPathExists is not enough: systemd does not look at it again when it restarts a service by itself.", `ExecCondition=test -e ${quote(`${o.app}/terminals.js`)}`]).map((line) => (line === "RestartSec=5" ? "RestartSec=1" : line)), ""].join("\n"),
    [PAGE]: ["[Unit]", "Description=Hwee, the page for your Claude sessions", "# Not Requires: the page must open, and say what is wrong, when the sessions are down.", `Wants=${SESSIONS} ${TERMINALS}`, `After=${SESSIONS} ${TERMINALS}`, "StartLimitIntervalSec=0", "",
      ...service("server.js", [`Environment=${quote(`DASHBOARD_HOST=${o.host}`)}`, "Environment=DASHBOARD_SPLIT=1"]), "", "[Install]", "WantedBy=default.target", ""].join("\n"),
    [RECORDER]: ["[Unit]", "Description=Hwee, measures memory and disk every 15 seconds", "", "[Service]", `ExecStart=${quote(`${o.app}/scripts/devmem`)} record`, "Restart=always", "RestartSec=10", "Nice=10", "OOMScoreAdjust=100", "MemoryMax=100M", "", "[Install]", "WantedBy=default.target", ""].join("\n"),
    [SLICE]: ["[Unit]", "Description=All sessions of Hwee together", "", "[Slice]", "# The rest is for the system and your own programs. No MemoryHigh: above it every session would crawl, and none would end.", "MemoryMax=66%", "MemorySwapMax=4G", ""].join("\n"),
  };
}
