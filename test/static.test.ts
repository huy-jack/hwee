import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { readPage, sendFile } from "../src/static.ts";

const root = mkdtempSync(join(tmpdir(), "page-")), text = "const a = 1;\n".repeat(200);
cpSync(join(import.meta.dirname, "../public"), join(root, "public"), { recursive: true });
test.after(() => rmSync(root, { recursive: true, force: true }));

test("a missing build stops the start and says what to do", () => assert.throws(() => readPage(root), /not built.*npm install/));

test("the files of the page: compressed, not sent twice, nothing else", async () => {
  mkdirSync(join(root, "dist/assets"), { recursive: true });
  writeFileSync(join(root, "dist/index.html"), "<!doctype html>"); writeFileSync(join(root, "dist/assets/index-abc.js"), text); writeFileSync(join(root, "private.txt"), "no");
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
    for (const path of ["/index.html", "/private.txt", "/../private.txt", "/%2e%2e/private.txt", "/assets", "/constructor", "/app.js"]) assert.equal((await ask(path)).res.statusCode, 404, path);
  } finally { server.close(); }
});
