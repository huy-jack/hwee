import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Written beside the old one first, so a crash never leaves half a secret. Only you can read it. */
export function writeSecret(path: string, value: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(`${path}.new`, `${value}\n`, { mode: 0o600 });
  renameSync(`${path}.new`, path);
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
 * A short password is safe only when nobody can try many. One count for everybody: through HTTPS every
 * device has the address of `tailscale serve`. Devices that are logged in do not use this.
 */
export class TryLimit {
  static readonly MAX = 5;
  static readonly WINDOW = 15 * 60_000;
  private wrong: number[] = [];
  /** Minutes to wait, or 0 when you can try now. */
  wait(now = Date.now()): number {
    this.wrong = this.wrong.filter((at) => now - at < TryLimit.WINDOW);
    return this.wrong.length < TryLimit.MAX ? 0 : Math.ceil((this.wrong[0] + TryLimit.WINDOW - now) / 60_000);
  }
  fail(now = Date.now()): void { this.wrong.push(now); }
}
