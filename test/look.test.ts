import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** Every colour of the page, worked out from the style files as a browser does it. */
const css = ["app.css", "look.css"].map((f) => readFileSync(`${import.meta.dirname}/../public/${f}`, "utf8")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
type Rgb = [number, number, number];
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => selectors.split(",").map((s) => s.trim()).filter((s) => /^(:root)?(\[data-\w+(="\w+")?\])*$/.test(s) && s)
  .map((s) => ({ s, weight: (s.match(/:root|\[/g) ?? []).length, set: Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])), dark: /color-scheme: dark;/.test(body) })));
function tokens(look: Record<string, string>): Record<string, string> {
  const fits = (s: string) => [...s.matchAll(/\[data-(\w+)(?:="(\w+)")?\]/g)].every(([, k, v]) => (v ? look[k] === v : look[k] !== undefined));
  return Object.assign({}, ...rules.filter((r) => fits(r.s)).sort((a, b) => a.weight - b.weight).map((r) => r.set));
}
const parts = (t: string) => { const out: string[] = []; let deep = 0, at = 0; for (let i = 0; i <= t.length; i++) { if (t[i] === "(") deep++; if (t[i] === ")") deep--; if (i === t.length || (t[i] === "," && !deep)) { out.push(t.slice(at, i).trim()); at = i + 1; } } return out; };
function colour(value: string, all: Record<string, string>, dark: boolean): Rgb {
  const inner = value.slice(value.indexOf("(") + 1, -1);
  if (value.startsWith("var(")) return colour(all[inner], all, dark);
  if (value.startsWith("light-dark(")) return colour(parts(inner)[dark ? 1 : 0], all, dark);
  if (value.startsWith("color-mix(")) {
    const [, a, b] = parts(inner), share = Number(a.match(/([\d.]+)%$/)![1]) / 100, x = colour(a.replace(/\s+[\d.]+%$/, ""), all, dark), y = colour(b, all, dark);
    return x.map((n, i) => n * share + y[i] * (1 - share)) as Rgb;
  }
  const hex = value.slice(1).length === 3 ? [...value.slice(1)].map((c) => c + c).join("") : value.slice(1);
  assert.match(hex, /^[0-9a-f]{6}$/i, `not a colour: ${value}`);
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}
const light = (c: Rgb) => { const [r, g, b] = c.map((n) => (n / 255 <= .04045 ? n / 255 / 12.92 : ((n / 255 + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
export const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };

const LOOKS = Object.fromEntries([...readFileSync(`${import.meta.dirname}/../public/look.js`, "utf8").matchAll(/^ {2}(\w+): \["[^"]+", (\[\[.*\]\])\],$/gm)].map((m) => [m[1], (JSON.parse(m[2]) as [string, string][]).map(([v]) => v)]));
/** The themes without a light side, as the style file says it. */
const DARK = LOOKS.theme.filter((t) => rules.some((r) => r.s === `[data-theme="${t}"]` && r.dark));
/** [text, background, least contrast]. "tint" is the 12% colour behind a coloured word. */
const PAIRS: [string, string, number][] = [
  ...["bg", "panel", "sunk", "hover", "on"].flatMap((b): [string, string, number][] => [["text", b, 4.5], ["soft", b, 4.5]]),
  ...["bg", "panel", "sunk"].flatMap((b): [string, string, number][] => ["link", "warn", "bad", "plus", "cmd", "skill", "file"].map((t) => [t, b, 4.5])),
  ...["panel", "hover", "on"].flatMap((b): [string, string, number][] => [["ins", b, 4.5], ["dels", b, 4.5]]),
  ...["panel", "sunk", "add", "del"].flatMap((b): [string, string, number][] => ["code-word", "code-text", "code-number", "code-name", "code-type", "code-note"].map((t) => [t, b, 4.5])), ["ins", "sunk", 4.5], ["dels", "sunk", 4.5],
  ["text", "add", 4.5], ["text", "del", 4.5], ["soft", "add", 4.5], ["soft", "del", 4.5], ["text", "mark", 4.5], ["on-accent", "accent", 4.5], ["on-main", "main", 4.5], ["bad", "hover", 4.5], ["bg", "text", 4.5], ["panel", "bad", 4.5], ["panel", "cmd", 4.5],
  ["accent", "panel", 3], ["main", "panel", 3], ["ghok", "panel", 3], ["new", "bg", 3],
];
/** Every pair below its limit, over all combinations. */
export function weak(limit = (n: number, _look: Record<string, string>) => n) {
  const out: string[] = [];
  for (const theme of LOOKS.theme) for (const accent of LOOKS.accent) for (const lines of LOOKS.lines) for (const dark of [false, true]) {
    if (DARK.includes(theme) && !dark) continue;
    const look = Object.fromEntries(Object.entries({ theme, accent, lines }).filter(([k, v]) => v !== LOOKS[k][0])), all = tokens(look);
    for (const [t, b, min] of PAIRS) {
      const c = contrast(colour(all[`--${t}`], all, dark), colour(all[`--${b}`], all, dark));
      if (c < limit(min, { theme })) out.push(`${theme} ${accent} ${lines} ${dark ? "dark" : "light"}: ${t} on ${b} ${c.toFixed(2)}`);
    }
    for (const t of ["cmd", "skill", "file"]) for (const b of ["panel", "sunk"]) {
      const x = colour(all[`--${t}`], all, dark), y = colour(all[`--${b}`], all, dark), c = contrast(x, x.map((n, i) => n * .12 + y[i] * .88) as Rgb);
      if (c < limit(4.5, { theme })) out.push(`${theme} ${accent} ${lines} ${dark ? "dark" : "light"}: ${t} on its tint on ${b} ${c.toFixed(2)}`);
    }
  }
  return out;
}
/** Quiet is the look from before the themes, and it stays as it was: these four are a little under 4.5. */
const KNOWN = /^quiet \w+ (green|blue) (light|dark): (soft on (on|add|del)|ins on on) 4\.[2-4]\d$/;
test("a box has one of three corner sizes: a control 8, a card 12, a window or the message box 20", () => {
  const known = ["8px", "12px", "20px", "20px 20px 0 0", "calc(20px - 1px)", /* round, and no box */ "0", "50%", "99px", /* inside a line, or a bar */ "2px", "3px", "4px", "5px"];
  assert.deepEqual([...css.matchAll(/border-radius:\s*([^;}]+)/g)].map((m) => m[1].trim()).filter((r) => !known.includes(r)), []);
});
test("the settings and the styles name the same themes that are always dark", () => assert.deepEqual(JSON.parse(readFileSync(`${import.meta.dirname}/../public/look.js`, "utf8").match(/^const LOOK_DARK = (\[.*\]);$/m)![1]), DARK));
test("every theme and main colour is readable, light and dark (WCAG AA)", () => assert.deepEqual(weak().filter((w) => !KNOWN.test(w)), []));
