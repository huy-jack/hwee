import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, dirname, join, replaceSync, WINDOWS } from "./path.ts";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { LINUX, VOICE_DIR } from "./paths.ts";
import { SPEAKER, speakerFiles } from "./speaker.ts";
import { VOICE_KEYS, voiceFiles, VOICES, type Voice } from "./voices.ts";
import { TAR } from "./windows.ts";

/* Gets the speech models: three for the microphone button (0.6 GB to load, 0.8 GB on the disk), and "speak" for spoken summaries (0.13 GB, 0.15 GB). */
const FROM = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
export type Model = Voice | "speak";
export const MODEL_KEYS: Model[] = [...VOICE_KEYS, "speak"];
const isHere = (m: Model) => (m === "speak" ? speakerFiles() : voiceFiles(m)) !== null;
/** What to load, each with its sum: one packed file with all of `files` in it, or the files themselves. */
function about(m: Model): { name: string; files: readonly string[]; packed: boolean; loads: { url: string; sha256: string; to: string }[] } {
  const v = m === "speak" ? SPEAKER : VOICES[m], { name, files } = v;
  if ("sums" in v) return { name, files, packed: false, loads: v.files.map((f, i) => ({ url: `${v.from}/${f}`, sha256: v.sums[i], to: join(name, f) })) };
  return { name, files, packed: true, loads: [{ url: `${FROM}/${m === "speak" ? "tts-models" : "asr-models"}/${name}.tar.bz2`, sha256: v.sha256, to: "model.tar.bz2" }] };
}
// Python on Linux: tar needs bzip2 there, and that is not always installed. The filter refuses a path outside of the folder.
const UNPACK = 'import sys, tarfile\nwith tarfile.open(sys.argv[1], "r:bz2") as t: t.extractall(sys.argv[2], filter="data")';
/** On a Mac and on Windows, tar can read bzip2 by itself, and Python can be missing. The file is already the one we know. */
export const unpack = (file: string, to: string): [string, string[]] => (LINUX ? ["python3", ["-I", "-c", UNPACK, file, to]] : [WINDOWS ? TAR : "/usr/bin/tar", ["-xjf", file, "-C", to]]);
/** The names of the models, or null when one is not known. */
export const askedVoices = (names: string[]): Model[] | null => (!names.length ? MODEL_KEYS : names.every((v) => MODEL_KEYS.includes(v as Model)) ? (names as Model[]) : null);

async function load(url: string, sha256: string, file: string): Promise<void> {
  const res = await fetch(url), hash = createHash("sha256");
  if (!res.ok || !res.body) throw new Error(`GitHub answers ${res.status} for ${basename(url)}.`);
  mkdirSync(dirname(file), { recursive: true });
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), async function* (chunks) { for await (const c of chunks) { hash.update(c); yield c; } }, createWriteStream(file));
  if (hash.digest("hex") !== sha256) throw new Error("The download is not the file we know. Nothing was installed.");
}

/** Checks each download against its known sum. A model that is there already is left alone. False when one did not work. */
export async function getVoices(voices: Model[]): Promise<boolean> {
  let good = true;
  mkdirSync(VOICE_DIR, { recursive: true, mode: 0o700 });
  for (const voice of voices) {
    const { name, files, packed, loads } = about(voice), to = join(VOICE_DIR, name);
    if (isHere(voice)) { console.log(`${voice}: it is there already.`); continue; }
    const tmp = mkdtempSync(join(VOICE_DIR, ".new-"));
    try {
      console.log(`${voice}: loading, this can take some minutes…`);
      for (const { url, sha256, to } of loads) await load(url, sha256, join(tmp, to));
      if (packed) execFileSync(...unpack(join(tmp, loads[0].to), tmp), { stdio: ["ignore", "ignore", "inherit"] });
      if (!files.every((f) => existsSync(join(tmp, name, f)))) throw new Error("A file is missing in the download.");
      rmSync(to, { recursive: true, force: true }); replaceSync(join(tmp, name), to, 10_000); // half a model from before, if any
      console.log(`${voice}: ready in ${to}`);
    } catch (e) { console.error(`${voice}: ${(e as Error).message}`); good = false; }
    finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  return good;
}
