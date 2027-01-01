import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "./path.ts";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8", ".png": "image/png", ".woff2": "font/woff2",
  ".bcmap": "application/octet-stream", ".pfb": "application/octet-stream", ".ttf": "application/octet-stream" /* PDF.js reads these three as bytes */ };
type File = { type: string; tag: string; cache: string; body: Buffer; /** Only for text. */ br?: Buffer; gzip?: Buffer };
export type Files = Map<string, File>;

/** Reads and compresses every file of the page once, at the start. Only these addresses exist: an address is never joined to a folder. */
export function readPage(root: string): Files {
  const files: Files = new Map(), dist = join(root, "dist");
  if (!existsSync(join(dist, "index.html"))) throw new Error(`The page is not built: ${dist}/index.html is missing. Run "npm install" in ${root}, then start again.`);
  for (const dir of [join(root, "public"), dist]) for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const file = join(entry.parentPath, entry.name), path = file.slice(dir.length), body = readFileSync(file);
    files.set(path === "/index.html" ? "/" : path, {
      type, body, tag: `W/"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`,
      cache: /^\/(assets|fonts|pdf)\//.test(path) ? "public, max-age=31536000, immutable" : "no-cache", // a new version of those gets a new name
      ...(type.includes("charset") && { br: brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 10, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } }), gzip: gzipSync(body, { level: 9 }) }),
    });
  }
  return files;
}

/** Sends a file of the page. False when no file has this address. */
export function sendFile(files: Files, req: IncomingMessage, res: ServerResponse, path: string): boolean {
  const file = files.get(path);
  if (req.method !== "GET" || !file) return false;
  res.setHeader("cache-control", file.cache);
  res.setHeader("etag", file.tag);
  if (file.gzip) res.setHeader("vary", "accept-encoding");
  if (req.headers["if-none-match"]?.split(/\s*,\s*/).includes(file.tag)) { res.writeHead(304).end(); return true; }
  const takes = String(req.headers["accept-encoding"] ?? "").split(",").filter((e) => !/;\s*q=0(\.0*)?\s*$/.test(e)).map((e) => e.split(";")[0].trim());
  const kind = (["br", "gzip"] as const).find((k) => file[k] && takes.includes(k)), body = kind ? file[kind]! : file.body;
  if (kind) res.setHeader("content-encoding", kind);
  res.writeHead(200, { "content-type": file.type, "content-length": body.length }).end(body);
  return true;
}

/* What a document of ours may load and do. */
const RULES = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
/** The document with the terminal is inside the page. What draws the terminal makes its own styles, and no other part of Hwee may do that. */
const TERMINAL_RULES = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
export const rulesOf = (path = ""): string => (path === "/terminal.html" ? TERMINAL_RULES : RULES);
