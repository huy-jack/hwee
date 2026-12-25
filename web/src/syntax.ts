/* What the colours of code need to know, without the page and without the grammars: the page, the worker and the tests use it. */

/* ---------- languages ---------- */
export const LANGUAGES = ["typescript", "tsx", "javascript", "jsx", "json", "css", "html", "markdown", "python", "swift", "shellscript", "sql", "yaml", "toml", "xml", "diff", "dockerfile", "kotlin", "go", "rust", "prisma"] as const;
export type Language = (typeof LANGUAGES)[number];
/** The end of a file name, and the short names after ``` in a message. */
const SHORT: Record<string, Language> = {
  ts: "typescript", mts: "typescript", cts: "typescript", js: "jsx", mjs: "jsx", cjs: "jsx", javascript: "jsx", node: "jsx", jsonc: "json", json5: "json", jsonl: "json", webmanifest: "json", htm: "html", md: "markdown", mdx: "markdown", py: "python", python3: "python", pyi: "python",
  sh: "shellscript", bash: "shellscript", zsh: "shellscript", shell: "shellscript", yml: "yaml", svg: "xml", plist: "xml", patch: "diff", docker: "dockerfile", kt: "kotlin", kts: "kotlin", golang: "go", rs: "rust",
};
export function languageNamed(name: string): Language | null {
  const n = name.toLowerCase();
  return Object.hasOwn(SHORT, n) ? SHORT[n] : (LANGUAGES.find((l) => l === n) ?? null);
}
export function languageOf(path: string): Language | null {
  const name = path.replace(/^.*\//, "");
  return /^(dockerfile|containerfile)(\.|$)/i.test(name) ? "dockerfile" : name.includes(".") ? languageNamed(name.replace(/^.*\./, "")) : null;
}

/* ---------- roles: what a part of the code is ---------- */
/** The names of the colours in app.css. A variable and a sign keep the colour of the text, role 0. */
export const ROLES = ["", "word", "text", "number", "name", "type", "note", "in", "out"] as const;
/** Scopes of the VS Code grammars. The longest one that fits wins, so a line here can take a part out of another. */
export const SCOPES: Record<(typeof ROLES)[number], string[]> = {
  "": ["keyword.operator", "storage.type.function.arrow", "meta.template.expression", "punctuation.definition.template-expression", "punctuation.section.embedded", "string.unquoted", "constant.other.option", "variable.css"],
  word: ["keyword", "storage", "keyword.operator.expression", "keyword.operator.new", "keyword.operator.logical.python", "constant.language.import-export-all", "markup.heading", "entity.name.section"],
  text: ["string", "punctuation.definition.string", "constant.other.symbol", "markup.inline.raw", "support.constant.property-value"],
  number: ["constant.numeric", "constant.language", "constant.character.escape", "constant.other.color", "keyword.other.unit", "support.constant"],
  name: ["entity.name.function", "support.function", "entity.other.attribute-name", "support.type.property-name", "entity.name.command", "markup.underline.link"],
  type: ["entity.name.type", "entity.name.class", "entity.other.inherited-class", "support.type", "support.class", "entity.name.tag", "entity.name.namespace"],
  note: ["comment", "punctuation.definition.comment", "string.quoted.docstring", "markup.quote"],
  in: ["markup.inserted"], out: ["markup.deleted"],
};
/** The parts of one line, one after the other: how many letters, which role, how many letters, which role. */
export type Parts = number[];
export type Asked = { id: number; language: Language; texts: string[] };
/** For each text its lines. */
export type Painted = Parts[][];
export type Told = { id: number; painted: Painted | null };
/** More than this stays without colours. The server cuts a change at the same length. */
export const MOST = 400_000;

/* ---------- the lines of a change ---------- */
export type Line = { kind: "add" | "del" | "hunk" | ""; /** The number beside it: of the new file, and for a removed line the one it had. */ n: number | ""; text: string; /** Its number in the old file. */ was: number };
/** A Git diff with the line numbers of the new file. */
export function linesOf(diff: string): Line[] {
  let was = 0, now = 0;
  return diff.split(/\r?\n/).flatMap((l): Line[] => {
    const hunk = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)/);
    if (hunk) { was = Number(hunk[1]); now = Number(hunk[2]); return now > 1 ? [{ kind: "hunk", n: "", text: hunk[3] || "…", was: 0 }] : []; }
    if (l[0] === "\\") return [{ kind: "hunk", n: "", text: "No empty line at the end", was: 0 }];
    if (l[0] === "-") return [{ kind: "del", n: was, text: l.slice(1), was: was++ }];
    if (l[0] === "+") return [{ kind: "add", n: now++, text: l.slice(1), was: 0 }];
    return [{ kind: "", n: now++, text: l.slice(1), was: was++ }];
  });
}
/** The lines of an edit that Claude makes: each has its sign, and no numbers. */
export const signedLines = (diff: string): Line[] => diff.split("\n").map((l) => ({ kind: l[0] === "+" ? "add" : l[0] === "-" ? "del" : "", n: "", text: l.slice(1), was: 0 }));

/** A text to colour, and which of its lines belongs to which line of the change. */
export type Side = { text: string; /** [line of the change, line of the text], both from 0. */ at: [number, number][] };
/**
 * The new file and the old one. A colour can start many lines above a change, such as in a long comment, so the lines alone are not enough.
 * Only the new file comes from the server: the change taken back gives the old one. Null when the file is not the one of this change.
 */
export function wholeSides(lines: Line[], file: string): Side[] | null {
  const now = file.split(/\r?\n/), old: string[] = [], added: Side = { text: file, at: [] }, removed: Side = { text: "", at: [] };
  let next = 0; // the line of the new file that comes after the last one of the old file
  const upTo = (n: number) => { while (next < n && next < now.length) old.push(now[next++]); return next === n; };
  for (const [i, l] of lines.entries()) {
    if (l.kind === "hunk") continue;
    if (l.kind === "del") {
      if (!upTo(next + l.was - 1 - old.length)) return null;
      removed.at.push([i, old.length]); old.push(l.text);
      continue;
    }
    const n = Number(l.n) - 1;
    if (now[n] !== l.text || !upTo(n)) return null;
    added.at.push([i, n]); next++;
    if (l.kind === "") { old.push(l.text); if (old.length !== l.was) return null; }
  }
  if (!removed.at.length) return [added];
  removed.text = old.join("\n"); // it ends at the last line of the change: what comes after it changes no colour before it
  return [added, removed];
}
/** Without the file: each part of the change alone. The colours can be wrong when a part starts inside a long comment or text. */
export function looseSides(lines: Line[]): Side[] {
  const out: Side[] = [];
  for (let from = 0; from < lines.length; ) {
    let to = from; while (to < lines.length && lines[to].kind !== "hunk") to++;
    for (const own of ["add", "del"] as const) {
      const part = lines.slice(from, to).flatMap((l, k) => (l.kind === own || l.kind === "" ? [{ l, i: from + k }] : []));
      // What did not change is on both sides, and takes its colour from the new one.
      if (part.some(({ l }) => l.kind === own) || (own === "add" && part.length)) out.push({ text: part.map(({ l }) => l.text).join("\n"), at: part.flatMap(({ l, i }, n): [number, number][] => (own === "add" || l.kind === own ? [[i, n]] : [])) });
    }
    from = to + 1;
  }
  return out;
}
/** The parts of every line of the change. A line whose length does not fit stays without colours. */
export function putBack(lines: Line[], sides: Side[], painted: Painted): (Parts | undefined)[] {
  const out: (Parts | undefined)[] = new Array(lines.length).fill(undefined);
  sides.forEach((s, k) => { for (const [i, n] of s.at) { const parts = painted[k]?.[n]; if (parts && fits(parts, lines[i].text)) out[i] = parts; } });
  return out;
}
export const fits = (parts: Parts, text: string) => { let sum = 0; for (let i = 0; i < parts.length; i += 2) sum += parts[i]; return sum === text.length; };
