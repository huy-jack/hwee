/** Finds the parts of code away from the page: a long file takes up to a second. It loads the grammar of a language when it first meets it. */
import { createHighlighterCore, type HighlighterCore, type LanguageInput, type ThemeRegistration } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { ROLES, SCOPES, type Asked, type Language, type Painted, type Parts, type Told } from "./syntax.ts";

const GRAMMARS: Record<Language, LanguageInput> = {
  typescript: () => import("shiki/langs/typescript.mjs"), tsx: () => import("shiki/langs/tsx.mjs"), javascript: () => import("shiki/langs/javascript.mjs"), jsx: () => import("shiki/langs/jsx.mjs"), json: () => import("shiki/langs/json.mjs"),
  css: () => import("shiki/langs/css.mjs"), html: () => import("shiki/langs/html.mjs"), markdown: () => import("shiki/langs/markdown.mjs"), python: () => import("shiki/langs/python.mjs"), swift: () => import("shiki/langs/swift.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"), sql: () => import("shiki/langs/sql.mjs"), yaml: () => import("shiki/langs/yaml.mjs"), toml: () => import("shiki/langs/toml.mjs"), xml: () => import("shiki/langs/xml.mjs"), diff: () => import("shiki/langs/diff.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"), kotlin: () => import("shiki/langs/kotlin.mjs"), go: () => import("shiki/langs/go.mjs"), rust: () => import("shiki/langs/rust.mjs"), prisma: () => import("shiki/langs/prisma.mjs"),
};
/** The page gives the real colours, so they can follow its theme. Here a colour is only the number of a role. */
const mark = (role: number) => `#${(role + 1).toString(16).padStart(6, "0")}`, roleOf = (colour = "") => Math.max(0, parseInt(colour.slice(1, 7), 16) - 1) || 0;
const theme: ThemeRegistration = { name: "roles", type: "dark", fg: mark(0), bg: "#ffffff", settings: [{ settings: { foreground: mark(0) } }, ...ROLES.map((role, n) => ({ scope: SCOPES[role], settings: { foreground: mark(n) } }))] };

let made: Promise<HighlighterCore> | undefined;
const maker = () => (made ??= createHighlighterCore({ themes: [theme], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) }));
export async function paint(language: Language, texts: string[]): Promise<Painted> {
  const shiki = await maker();
  if (!shiki.getLoadedLanguages().includes(language)) await shiki.loadLanguage(GRAMMARS[language]);
  return texts.map((text) => shiki.codeToTokensBase(text, { lang: language, theme: "roles", tokenizeMaxLineLength: 2_000 }).map((line) => {
    const parts: Parts = [];
    for (const { content, color } of line) {
      const role = content.trim() ? roleOf(color) : (parts.at(-1) ?? 0); // a space has no colour, so it joins the part before it
      if (parts.length && parts.at(-1) === role) parts[parts.length - 2] += content.length; else parts.push(content.length, role);
    }
    return parts;
  }));
}

const home = self as unknown as { postMessage(told: Told): void; onmessage: (e: MessageEvent<Asked>) => void };
home.onmessage = async ({ data: { id, language, texts } }) => {
  try { home.postMessage({ id, painted: await paint(language, texts) }); }
  catch (e) { console.warn("No colours for this code:", e); home.postMessage({ id, painted: null }); }
};
