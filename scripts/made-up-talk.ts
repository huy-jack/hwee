import { appendFileSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "./temp.ts";
import { join, tmpdir } from "../src/path.ts";
import { after } from "node:test";
import { galleryOf } from "../src/gallery.ts";

/* Made-up conversations with pictures, for the tests. */
export const dir = mkdtempSync(join(tmpdir(), "gallery-")); after(() => rmSync(dir, { recursive: true, force: true }));
export const T = 1_700_000_000_000, png = (width: number, height: number, more = "") => { const b = Buffer.alloc(24); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20); return Buffer.concat([b, Buffer.from(more)]); };
let n = 0;
/** A conversation in its own folder. Each line is one second later than the last. */
export function talk(start = T) {
  const cwd = join(dir, `work${++n}`), path = join(dir, `${n}.jsonl`); mkdirSync(cwd); writeFileSync(path, "");
  let at = start, id = 0;
  const add = (line: object) => { at += 1000; appendFileSync(path, `${JSON.stringify({ timestamp: new Date(at).toISOString(), cwd, ...line })}\n`); };
  return {
    cwd, path, start: start + 1000, gallery: () => galleryOf(path),
    file: (name: string, data: Buffer | string = png(100, 50), changed = at + 500) => { const full = join(cwd, name); mkdirSync(join(full, ".."), { recursive: true }); writeFileSync(full, data); utimesSync(full, changed / 1000, changed / 1000); return full; },
    you: (text: string, more: object = {}) => add({ type: "user", uuid: `u${++id}`, message: { content: text }, ...more }),
    says: (text: string, stop = "end_turn") => { add({ type: "assistant", uuid: `a${++id}`, message: { stop_reason: stop, content: [{ type: "text", text }] } }); return `a${id}`; },
    call: (tool: string, input: object, ...back: (string | Buffer)[]) => {
      add({ type: "assistant", uuid: `c${++id}`, message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${id}`, name: tool, input }] } });
      add({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${id}`, content: back.map((b) => (typeof b === "string" ? { type: "text", text: b } : { type: "image", source: { type: "base64", media_type: "image/png", data: b.toString("base64") } })) }] } });
    },
    add,
  };
}
