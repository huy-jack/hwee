import type { IncomingHttpHeaders } from "node:http";
import { BlockList, isIP } from "node:net";

/* Which way a request came. From the open internet nobody can use the password: there only a passkey logs in. */

/** This computer, a home network, and the devices of Tailscale (100.64.0.0/10 and fd7a:115c:a1e0::/48, which is in fc00::/7). */
const NEAR = new BlockList();
for (const [net, bits] of [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["169.254.0.0", 16], ["100.64.0.0", 10]] as const) NEAR.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) NEAR.addSubnet(net, bits, "ipv6");
function isNear(address: string): boolean {
  const at = address.replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/i, ""), kind = isIP(at);
  return kind > 0 && NEAR.check(at, kind === 4 ? "ipv4" : "ipv6");
}

/**
 * Tailscale marks what comes through Funnel, and takes the mark off when a visitor sends it. The second look is for every
 * other way to put the page on the internet: one address in the list that is not near is enough, and so is one that nobody can read.
 */
export function isPublic(headers: IncomingHttpHeaders): boolean {
  if (headers["tailscale-funnel-request"] !== undefined) return true;
  const via = headers["x-forwarded-for"];
  return via !== undefined && String(via).split(",").some((one) => !isNear(one.trim()));
}
/**
 * The device that tries a password, as far as it can be known: the count of wrong tries is for each one. A proxy on this
 * computer, such as Tailscale, says for whom it asks, and its last word is the one that it saw itself. Nobody else is
 * believed: a sender could give another name with every try.
 */
export function sourceOf(peer: string | undefined, here: string | undefined, headers: IncomingHttpHeaders): string {
  const clean = (a = "") => a.replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/i, "").toLowerCase(), from = clean(peer);
  if (from !== clean(here) && from !== "::1" && !from.startsWith("127.")) return from;
  const via = clean(String(headers["x-forwarded-for"] ?? "").split(",").pop()!.trim());
  return isIP(via) ? via : from;
}
/** Hwee itself speaks only HTTP. Who says this and has no HTTPS gets a cookie that their own browser refuses, nothing more. */
export const isHttps = (headers: IncomingHttpHeaders): boolean => headers["x-forwarded-proto"] === "https";

/** What `tailscale serve status --json` says. */
export type Serve = { TCP?: Record<string, { HTTPS?: boolean; TCPForward?: string }>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>; AllowFunnel?: Record<string, boolean>; Foreground?: Record<string, Serve> };
/**
 * If the open internet can come to this port. "raw": Funnel sends the bytes on without a look at them, so a
 * request has no mark and a stranger looks like you at home. The server takes no password while it sees one.
 */
export function funnelOf(config: Serve, port: number): "off" | "web" | "raw" {
  const here = (to = "") => new RegExp(`(^|:)${port}(/|$)`).test(to);
  const all = Object.entries(config.AllowFunnel ?? {}).filter(([, on]) => on).map(([at]) => {
    if (here(config.TCP?.[at.slice(at.lastIndexOf(":") + 1)]?.TCPForward)) return "raw";
    return Object.values(config.Web?.[at]?.Handlers ?? {}).some((h) => here(h.Proxy)) ? "web" : "off";
  });
  for (const one of Object.values(config.Foreground ?? {})) all.push(funnelOf(one, port));
  return all.includes("raw") ? "raw" : all.includes("web") ? "web" : "off";
}
