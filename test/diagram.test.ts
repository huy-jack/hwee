import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, onItsSide, readable } from "../web/src/diagram.ts";

test("diagram: only a flow that goes sideways is turned to go down", () => {
  assert.equal(onItsSide("flowchart LR\n A --> B"), "flowchart TB\n A --> B");
  assert.equal(onItsSide("graph RL; A-->B"), "graph TB; A-->B");
  assert.equal(onItsSide("%% flowchart LR is a word here\n\n  flowchart LR\n A"), "%% flowchart LR is a word here\n\n  flowchart TB\n A");
  assert.equal(onItsSide("---\ntitle: a LR b\n---\nflowchart LR\n A"), "---\ntitle: a LR b\n---\nflowchart TB\n A");
  // The direction of a group inside it, and every other diagram, stays.
  for (const t of ["flowchart TB\n subgraph x\n direction LR\n end", "sequenceDiagram\n A->>B: graph LR", "flowchart LRX", ""]) assert.equal(onItsSide(t), undefined, t);
});

test("diagram: a box with a colour of its own gets words you can read", () => {
  assert.equal(readable("classDef ok fill:#d1fae5,stroke:#059669"), "classDef ok fill:#d1fae5,stroke:#059669,color:#111");
  assert.equal(readable("  style A fill:#1e3a5f;"), "  style A fill:#1e3a5f,color:#fff;");
  assert.equal(readable("style A fill:#fff"), "style A fill:#fff,color:#111");
  // A colour for the words that is already there wins. `background-color` or a colour with a name is not touched.
  for (const t of ["style A fill:#fff,color:#333", "style A fill:red", "A[\"fill:#fff\"] --> B", "class A ok"]) assert.equal(readable(t), t);
});

test("diagram: the text cannot change the look or the safety settings", () => {
  const l = { key: "", dark: false, bg: "#fff", box: "#eee", line: "#ccc", edge: "#666", text: "#111", soft: "#555", note: "#ffc", tones: Array(6).fill("#00f"), tints: Array(6).fill("#ccf"), font: "Inter", size: "14px" }, { secure, themeVariables } = asked(l);
  for (const name of ["secure", "securityLevel", "themeCSS", "themeVariables", "maxEdges"]) assert.ok(secure.includes(name), name);
  // A colour that is missing in the look would draw a black part.
  for (const [name, v] of Object.entries(themeVariables)) assert.ok(v !== undefined && !String(v).includes("undefined"), name);
});
