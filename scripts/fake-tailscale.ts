import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** For the tests: a program that answers like `tailscale` and changes nothing. A test must never ask the real one: that one can close the door to your phone. */
export function fakeTailscale() {
  const dir = mkdtempSync(join(tmpdir(), "fake-tailscale-")), command = join(dir, "tailscale"), log = join(dir, "log");
  writeFileSync(command, `#!/bin/sh\necho "$*" >> "${log}"\nwhile [ -e "${dir}/slow" ]; do sleep 0.05; done\ncase "$1 $2" in\n  "status --json") cat "${dir}/status.json" ;;\n  "serve status") cat "${dir}/serve.json" ;;\n  *) echo "The fake one knows only status." >&2; exit 1 ;;\nesac\n`);
  chmodSync(command, 0o755);
  const put = (status: object | null, /** Null: it does not say what it serves. */ serve: object | null = {}) => { writeFileSync(join(dir, "status.json"), status ? JSON.stringify(status) : "no answer"); writeFileSync(join(dir, "serve.json"), serve ? JSON.stringify(serve) : "no answer"); };
  put(null);
  return { command, put, /** While it is slow, a question waits. */ slow: (on: boolean) => { if (on) writeFileSync(join(dir, "slow"), ""); else rmSync(join(dir, "slow"), { force: true }); }, asked: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
}
/** What the real one says, with other names. */
export const status = (more: object = {}, state = "Running") => ({
  BackendState: state, CurrentTailnet: { Name: "example.com" }, User: { 7: { ID: 7, LoginName: "anna@example.com", DisplayName: "Anna" } },
  Self: { ID: "n1", UserID: 7, HostName: "box", DNSName: "box.example.ts.net.", OS: "linux", ...more },
  Peer: { a: { ID: "n2", HostName: "phone", OS: "iOS" }, b: { ID: "n3", HostName: "of a friend", OS: "", ShareeNode: true }, c: { ID: "n4", HostName: "shared", OS: "windows", ShareeNode: true } },
});
export const serving = (port: number, open = false, at = 443, to = "http://127.0.0.1") => ({ TCP: { [at]: { HTTPS: true } }, Web: { [`box.example.ts.net:${at}`]: { Handlers: { "/": { Proxy: `${to}:${port}` } } } }, ...(open ? { AllowFunnel: { [`box.example.ts.net:${at}`]: true } } : {}) });
