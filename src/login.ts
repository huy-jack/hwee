import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, replaceSync } from "./path.ts";

/** Written beside the old one first, so a crash never leaves half a secret. Only you can read it. */
export function writeSecret(path: string, value: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(`${path}.new`, `${value}\n`, { mode: 0o600 });
  replaceSync(`${path}.new`, path);
}

/** Only a salted hash is saved, so the file does not show the password. */
export function hashPassword(password: string): string {
  if (password.length < 8) throw new Error("The password needs at least 8 characters.");
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(password, salt, 32).toString("hex")}`;
}
export function isPassword(password: string, saved: string): boolean {
  const [salt, hash] = saved.trim().split(":");
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}

/**
 * A short password is safe only when nobody can try many. Each device has its own count, so one that guesses does not
 * stop yours. All together have a second, larger count: a sender who comes from many addresses still gets no more
 * than that. Only your own network can try at all (gate.ts). Devices that are logged in do not use this.
 */
export class TryLimit {
  static readonly MAX = 5;
  static readonly ALL = 20;
  static readonly WINDOW = 15 * 60_000;
  /** Never more than ALL: a wrong try counts only when no wait is on. */
  private wrong: { at: number; from: string }[] = [];
  /** Minutes that this device has to wait, or 0 when it can try now. */
  wait(from: string, now = Date.now()): number {
    this.wrong = this.wrong.filter((w) => now - w.at < TryLimit.WINDOW);
    const until = (list: { at: number }[], max: number) => (list.length < max ? 0 : list[list.length - max].at + TryLimit.WINDOW);
    const free = Math.max(until(this.wrong.filter((w) => w.from === from), TryLimit.MAX), until(this.wrong, TryLimit.ALL));
    return free ? Math.ceil((free - now) / 60_000) : 0;
  }
  fail(from: string, now = Date.now()): void { this.wrong.push({ at: now, from }); }
}
