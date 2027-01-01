import { existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve, slash } from "./path.ts";
import { findProfile, HOME, type Profile } from "./profile.ts";

/** What both services need to read a request and to answer it. */

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
}

export async function readBody(req: IncomingMessage, max = 500_000): Promise<Record<string, any>> {
  let text = "";
  req.setEncoding("utf8"); // a letter can be split over two chunks
  for await (const chunk of req) {
    text += chunk;
    if (text.length > max) throw new HttpError(413, "Message too long.");
  }
  try { return text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, "Bad JSON."); }
}

export function parseProfile(value: unknown): Profile {
  const found = findProfile(value);
  if (!found) throw new HttpError(400, "Unknown profile.");
  return found.id;
}
export function parseText(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, "Write a message first.");
  return value.trim();
}
/** A worktree can be removed later; then Claude Code goes on in the main checkout, and so does this. */
export const standingFolder = (cwd: string): string => (existsSync(cwd) ? cwd : cwd.replace(/\/\.claude\/worktrees\/.*$/, ""));
export function parseFolder(value: unknown): string {
  const path = resolve(slash(String(value ?? "")).replace(/^~(?=\/|$)/, HOME));
  if (path !== HOME && !path.startsWith(`${HOME}/`)) throw new HttpError(400, "The folder must be inside your home folder.");
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(400, `Folder not found: ${path}`);
  return path;
}
