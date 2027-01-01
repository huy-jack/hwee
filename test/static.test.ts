import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join, tmpdir } from "../src/path.ts";
import { test } from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { mkdtempSync } from "../scripts/temp.ts";
import { readPage, rulesOf, sendFile } from "../src/static.ts";

const root = mkdtempSync(join(tmpdir(), "page-")), text = "const a = 1;\n".repeat(200);
cpSync(join(import.meta.dirname, "../public"), join(root, "public"), { recursive: true });
test.after(() => rmSync(root, { recursive: true, force: true }));

test("a missing build stops the start and says what to do", () => assert.throws(() => readPage(root), /not built.*npm install/));

test("the files of the page: compressed, not sent twice, nothing else", async () => {
  mkdirSync(join(root, "dist/assets"), { recursive: true });
  writeFileSync(join(root, "dist/index.html"), "<!doctype html>"); writeFileSync(join(root, "dist/assets/index-abc.js"), text); writeFileSync(join(root, "private.txt"), "no");
  const pdf = "/pdf/6.5.438", parts = { "/assets/pdf.worker-abc.mjs": "text/javascript; charset=utf-8", [`${pdf}/wasm/openjpeg_nowasm_fallback.js`]: "text/javascript; charset=utf-8", [`${pdf}/cmaps/H.bcmap`]: "application/octet-stream", [`${pdf}/standard_fonts/a.pfb`]: "application/octet-stream", [`${pdf}/standard_fonts/a.ttf`]: "application/octet-stream" };
  for (const path of Object.keys(parts)) { mkdirSync(join(root, "dist", path, ".."), { recursive: true }); writeFileSync(join(root, "dist", path), text); }
  writeFileSync(join(root, "dist", pdf, "cmaps/LICENSE"), "a licence");
  const page = readPage(root), server = createServer((req, res) => { if (!sendFile(page, req, res, new URL(req.url!, "http://x").pathname)) res.writeHead(404).end(); }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const ask = (path: string, headers: Record<string, string> = {}) => new Promise<{ res: IncomingMessage; body: Buffer }>((done, fail) => get({ port: (server.address() as AddressInfo).port, path, headers }, async (res) => done({ res, body: Buffer.concat(await res.toArray()) })).on("error", fail));
  try {
    const plain = await ask("/assets/index-abc.js"), br = await ask("/assets/index-abc.js", { "accept-encoding": "gzip, deflate, br, zstd" }), gzip = await ask("/assets/index-abc.js", { "accept-encoding": "gzip, br;q=0" });
    assert.equal(plain.body.toString(), text); assert.equal(plain.res.headers["content-encoding"], undefined);
    assert.equal(br.res.headers["content-encoding"], "br"); assert.equal(brotliDecompressSync(br.body).toString(), text);
    assert.equal(gzip.res.headers["content-encoding"], "gzip"); assert.equal(gunzipSync(gzip.body).toString(), text);
    assert.equal(br.res.headers.vary, "accept-encoding"); assert.match(br.res.headers["cache-control"]!, /immutable/);
    const start = await ask("/"), again = await ask("/", { "if-none-match": `"x", ${start.res.headers.etag}` });
    assert.equal(start.res.headers["cache-control"], "no-cache"); assert.equal(start.res.headers["content-type"], "text/html; charset=utf-8");
    assert.equal(again.res.statusCode, 304); assert.equal(again.body.length, 0);
    assert.equal((await ask("/icon.png", { "accept-encoding": "br" })).res.headers["content-encoding"], undefined);
    for (const path of ["/index.html", "/private.txt", "/../private.txt", "/%2e%2e/private.txt", "/assets", "/constructor", "/app.js", `${pdf}/cmaps/LICENSE`]) assert.equal((await ask(path)).res.statusCode, 404, path);
    // What reads a PDF: its address has the version in it, so a browser keeps it.
    for (const [path, type] of Object.entries(parts)) {
      const { res, body } = await ask(path); assert.deepEqual([res.statusCode, res.headers["content-type"], String(body)], [200, type, text], path);
      assert.match(res.headers["cache-control"]!, /immutable/, path); assert.equal((await ask(path, { "accept-encoding": "br" })).res.headers["content-encoding"], type.startsWith("text/") ? "br" : undefined, path);
    }
  } finally { server.close(); }
});

test("the policy of the page stays strict, also with a reader for PDF files", () => assert.equal(rulesOf("/"), "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"));
