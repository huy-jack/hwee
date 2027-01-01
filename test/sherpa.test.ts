import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { noSherpa, SHERPA_ARGS } from "../src/sherpa.ts";

test("the speech library gets its own onnxruntime, not the older one of Windows", { skip: noSherpa() || false }, () => {
  const code = `const { sherpa } = await import(${JSON.stringify(new URL("../src/sherpa.ts", import.meta.url).href)}); if (typeof sherpa().OfflineTts !== "function") throw new Error("no library");
    console.log(JSON.stringify(process.report.getReport().sharedObjects.filter((o) => /onnxruntime/i.test(o))));`;
  const all: string[] = JSON.parse(execFileSync(process.execPath, [...SHERPA_ARGS, "--input-type=module", "-e", code], { encoding: "utf8" }));
  assert.equal(all.length, 1, all.join(", ")); assert.match(all[0], /sherpa-onnx-/);
});
