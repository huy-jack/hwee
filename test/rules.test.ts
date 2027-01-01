import "../scripts/fresh-state.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { home, madeUpApi } from "../scripts/made-up-api.ts";
import { WINDOWS } from "../src/path.ts";

test("Claude is told that you can open and download files, after the rule for pictures", async () => {
  // Letter for letter from section 7 of docs/superpowers/specs/2026-12-28-files-in-the-answer-design.md.
  const RULE = "The user can open and download files from your answer, also on a phone. When you made a file for the user, such as a PDF, a spreadsheet or a report, name it in your last answer as a Markdown link on its own line, with the full path from the first /: `[report.pdf](</full/path/report.pdf>)`. Name only the files that the user needs. This is for your answers here, not for files, commit messages, pull requests, tickets or posts.".replace("from the first /", WINDOWS ? "with its drive and with / between its parts" : "from the first /").replace("</full/", WINDOWS ? "<C:/full/" : "</full/");
  const api = await madeUpApi(), h = await home(api);
  try {
    await h.session("a", "Say hello");
    const told: string = JSON.parse(api.of("a")[0].system).map((b: { text?: string }) => b.text ?? "").join("\n"), at = told.indexOf(RULE);
    assert.ok(at >= 0, "the rule is there, letter for letter");
    assert.ok(told.indexOf("The page shows images, videos and sound files") < at && told.indexOf("The page shows images") >= 0, "after the rule for pictures");
  } finally { await h.end(); api.stop(); }
});
