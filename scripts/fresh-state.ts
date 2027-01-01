// The first import of the tests: pins and open sessions of a test never go in the real state folder.
import { writeFileSync } from "node:fs";
import { mkdtempSync } from "./temp.ts";
import { join, tmpdir } from "../src/path.ts";
process.env.DASHBOARD_STATE_DIR = mkdtempSync(join(tmpdir(), "dashboard-test-"));
process.env.DASHBOARD_PUSH_WAIT_MS = "20"; // no test waits seconds for a second try
process.env.DASHBOARD_DELETED_DIR = join(process.env.DASHBOARD_STATE_DIR, "deleted");
// Two profiles, one with a rule for its folders. Many tests need more than one.
writeFileSync(join(process.env.DASHBOARD_STATE_DIR, "profiles.json"), JSON.stringify({ profiles: [
  { id: "acme", name: "Acme", dir: "~/.claude-acme", folders: ["~/dev/acme"], colour: "pink" }, { id: "private", name: "Private", dir: null, colour: "teal" }] }));
