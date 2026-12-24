/**
 * Makes the key that signs every release: `npm run release:key`. Once for each owner of the repo.
 * The key goes to ~/.config/hwee-release, outside of this repo, and only you can read it. Its public half goes into src/release-key.ts: commit that.
 * Keep a copy of the key in your password manager. Without it, nobody gets an update from the page any more, and each user has to install one version by hand.
 */
import { execFileSync } from "node:child_process";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { KEYS } from "../src/release-key.ts";

const DIR = join(homedir(), ".config/hwee-release"), FILE = join(DIR, "sign.pem"), LIST = join(import.meta.dirname, "../src/release-key.ts");
if (existsSync(FILE)) console.log(`${FILE} is there already. It stays.`);
else {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  writeFileSync(FILE, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  console.log(`Made ${FILE}`);
}
const open = createPublicKey(readFileSync(FILE)).export({ type: "spki", format: "der" }).toString("base64");
if (KEYS.includes(open)) console.log("src/release-key.ts has its public half already.");
else {
  const text = readFileSync(LIST, "utf8"), next = text.replace(/\];\n$/, `  "${open}",\n];\n`);
  if (next === text) throw new Error("src/release-key.ts does not end with the list.");
  writeFileSync(LIST, next);
  console.log("Its public half is in src/release-key.ts now. Commit that file.");
}
execFileSync("git", ["config", "hwee.signkey", FILE], { cwd: import.meta.dirname });
console.log(`\nNow keep a copy of ${FILE} in your password manager. When it is lost, updates from the page end for everybody.`);
