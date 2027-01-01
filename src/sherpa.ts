import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, WINDOWS } from "./path.ts";

/*
 * The library of the speech models. It needs its own onnxruntime.dll, which lies beside it. Windows 11 has an older one in its system folder, and Node
 * tells Windows to look there first (the rule "PreferSystem32"), so every model would end its process. A library that is in the process already is not
 * looked for again. So on Windows the right one comes first, by its full path, and stays. That needs `node:ffi`, which Node.js has from version 26.
 */
const NAME = "onnxruntime.dll", OLD = join(process.env.SystemRoot ?? "C:/Windows", "System32", NAME);
/** For each process that loads the library. Nothing on other systems. */
export const SHERPA_ARGS = WINDOWS ? ["--disable-warning=ExperimentalWarning", ...(process.allowedNodeEnvironmentFlags.has("--experimental-ffi") ? ["--experimental-ffi"] : [])] : [];
/** Why speech cannot work with this Node.js, or "". */
export const noSherpa = (): string => (WINDOWS && existsSync(OLD) && parseInt(process.versions.node) < 26 ? "Speech needs Node.js 26 or newer on this Windows: now only the Vietnamese model can hear you, and nothing speaks. Windows has an older copy of a library that speech uses, and an older Node.js takes that one" : "");
type Ffi = { dlopen(path: string, symbols: object): unknown };
/** Kept, so nothing closes it again. */
let first: unknown;
export function sherpa(): any {
  const need = createRequire(import.meta.url);
  if (WINDOWS && !first && existsSync(OLD)) {
    const ffi = process.getBuiltinModule("node:ffi" as "node:fs") as unknown as Ffi | undefined;
    if (!ffi) throw new Error(noSherpa() || "This Node.js cannot load the library for speech.");
    first = ffi.dlopen(join(dirname(createRequire(need.resolve("sherpa-onnx-node")).resolve(`sherpa-onnx-win-${process.arch}`)), NAME), {});
  }
  return need("sherpa-onnx-node");
}
