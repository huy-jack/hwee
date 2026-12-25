import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { LINUX, VOICE_DIR } from "./paths.ts";
import { SPEAKER, speakerFiles } from "./speaker.ts";
import { VOICE_FILES, VOICE_KEYS, voiceFiles, VOICES, type Voice } from "./voices.ts";

/* Gets the speech models: two for the microphone button (0.6 GB to load, 0.8 GB on the disk), and "speak" for spoken summaries (0.13 GB, 0.15 GB). */
const FROM = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
export type Model = Voice | "speak";
export const MODEL_KEYS: Model[] = [...VOICE_KEYS, "speak"];
const isHere = (m: Model) => (m === "speak" ? speakerFiles() : voiceFiles(m)) !== null;
const about = (m: Model): { name: string; sha256: string; files: readonly string[]; from: string } => (m === "speak" ? { ...SPEAKER, from: "tts-models" } : { ...VOICES[m], files: VOICE_FILES, from: "asr-models" });
// Python on Linux: tar needs bzip2 there, and that is not always installed. The filter refuses a path outside of the folder.
const UNPACK = 'import sys, tarfile\nwith tarfile.open(sys.argv[1], "r:bz2") as t: t.extractall(sys.argv[2], filter="data")';
/** On a Mac, tar can read bzip2 by itself, and Python can be missing. The file is already the one we know. */
export const unpack = (file: string, to: string): [string, string[]] => (LINUX ? ["python3", ["-I", "-c", UNPACK, file, to]] : ["/usr/bin/tar", ["-xjf", file, "-C", to]]);
/** The names of the models, or null when one is not known. */
export const askedVoices = (names: string[]): Model[] | null => (!names.length ? MODEL_KEYS : names.every((v) => MODEL_KEYS.includes(v as Model)) ? (names as Model[]) : null);

/** Checks each download against its known sum. A model that is there already is left alone. False when one did not work. */
export async function getVoices(voices: Model[]): Promise<boolean> {
  let good = true;
  mkdirSync(VOICE_DIR, { recursive: true, mode: 0o700 });
  for (const voice of voices) {
    const { name, sha256, files, from } = about(voice), to = join(VOICE_DIR, name);
    if (isHere(voice)) { console.log(`${voice}: it is there already.`); continue; }
    const tmp = mkdtempSync(join(VOICE_DIR, ".new-"));
    try {
      console.log(`${voice}: loading, this can take some minutes…`);
      const res = await fetch(`${FROM}/${from}/${name}.tar.bz2`), hash = createHash("sha256"), file = join(tmp, "model.tar.bz2");
      if (!res.ok || !res.body) throw new Error(`GitHub answers ${res.status}.`);
      await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), async function* (chunks) { for await (const c of chunks) { hash.update(c); yield c; } }, createWriteStream(file));
      if (hash.digest("hex") !== sha256) throw new Error("The download is not the file we know. Nothing was installed.");
      execFileSync(...unpack(file, tmp), { stdio: ["ignore", "ignore", "inherit"] });
      if (!files.every((f) => existsSync(join(tmp, name, f)))) throw new Error("A file is missing in the download.");
      rmSync(to, { recursive: true, force: true }); renameSync(join(tmp, name), to); // half a model from before, if any
      console.log(`${voice}: ready in ${to}`);
    } catch (e) { console.error(`${voice}: ${(e as Error).message}`); good = false; }
    finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  return good;
}
