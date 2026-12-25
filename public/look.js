"use strict";
/* How this device shows the page. It runs before the first paint, so a chosen theme never flashes. */
const LOOK = {
  scheme: ["Light or dark", [["auto", "Same as the device"], ["light", "Light"], ["dark", "Dark"]]],
  theme: ["Theme", [["quiet", "Quiet"], ["paper", "Paper"], ["slate", "Slate"], ["black", "Black"], ["dracula", "Dracula"], ["contrast", "High contrast"]]],
  accent: ["Main colour", [["normal", "Normal"], ["none", "None"], ["blue", "Blue"], ["purple", "Purple"], ["green", "Green"], ["orange", "Orange"], ["pink", "Pink"]]],
  font: ["Text font", [["system", "System"], ["inter", "Inter"], ["vietnam", "Be Vietnam Pro"], ["serif", "Source Serif 4"], ["lexend", "Lexend"]]],
  code: ["Code font", [["system", "System"], ["jetbrains", "JetBrains Mono"], ["plex", "IBM Plex Mono"]]],
  size: ["Text size", [["small", "Small"], ["normal", "Normal"], ["large", "Large"], ["huge", "Extra large"]]],
  codesize: ["Code size", [["small", "Small"], ["normal", "Normal"], ["large", "Large"], ["huge", "Extra large"]]],
  spacing: ["Spacing", [["compact", "Compact"], ["normal", "Normal"], ["relaxed", "Relaxed"]]],
  width: ["Conversation width", [["narrow", "Narrow"], ["normal", "Normal"], ["wide", "Wide"], ["full", "Full"]]],
  lines: ["Added and removed lines", [["green", "Green and red"], ["blue", "Blue and orange"]]],
  motion: ["Motion", [["auto", "Same as the device"], ["off", "Off"]]],
  mark: ["Colour mark for each profile", [["off", "Off"], ["on", "On"]]],
};
/** These themes have no light side. look.css says the same with `color-scheme: dark`. */
const LOOK_DARK = ["black", "dracula"];
/** The look from before these choices: "normal", or the first one. */
const lookFirst = (key) => (LOOK[key][1].some(([v]) => v === "normal") ? "normal" : LOOK[key][1][0][0]);
function lookOf(key) {
  let value = null;
  try { value = localStorage.getItem(`look:${key}`); } catch { /* private window */ }
  return LOOK[key][1].some(([v]) => v === value) ? value : lookFirst(key);
}
const bars = [...document.querySelectorAll('meta[name="theme-color"]')].map((node) => [node, node.content]);
/** The bar of the browser or the phone gets the colour of the page. */
function drawBar() {
  const own = lookOf("theme") === "quiet" && lookOf("scheme") === "auto";
  if (document.body) for (const [node, first] of bars) node.content = own ? first : getComputedStyle(document.body).backgroundColor;
}
function drawLook() {
  for (const key in LOOK) { const value = lookOf(key); if (value === lookFirst(key)) delete document.documentElement.dataset[key]; else document.documentElement.dataset[key] = value; }
  drawBar();
}
/** `null` brings the normal look back. */
function setLook(key, value) {
  try { if (value === null || value === lookFirst(key)) localStorage.removeItem(`look:${key}`); else localStorage.setItem(`look:${key}`, value); } catch { /* private window */ }
  drawLook();
}
drawLook();
addEventListener("DOMContentLoaded", drawBar);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", drawBar);
addEventListener("storage", (e) => { if (e.key === null || e.key.startsWith("look:")) drawLook(); }); // changed in another tab
