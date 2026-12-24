/* What the page and the drawing worker both know about a diagram. No page and no React here, so the tests can load it. */

/** The colours and fonts of the page, as plain values: a picture cannot read a colour of the page. */
export type Look = { key: string; dark: boolean; bg: string; box: string; line: string; edge: string; text: string; soft: string; note: string; tones: string[]; tints: string[]; font: string; size: string };
/** A font file of the page. The parts with Vietnamese letters are files of their own. */
export type Face = { key: string; family: string; weight: string; range: string; data: ArrayBuffer };
export type Ask = { id: number; text: string; look: Look; faces: Face[]; width: number };
export type Picture = { svg: string; width: number; height: number };
export type Said = { id: number } & (Picture | { error: string; /** The same text gives the same mistake. */ final: boolean });

/** Quiet, like the page: grey boxes and lines. Colour only where a diagram has parts to tell apart. */
export function asked(l: Look) {
  const each = (name: string, of: string[], n: number, from = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${name}${i + from}`, of[i % of.length]]));
  const words = (names: string) => Object.fromEntries(names.split(" ").map((n) => [n, l.text]));
  return {
    theme: "base" as const, darkMode: l.dark, fontFamily: l.font,
    // The text of a diagram may not change these. Else one copied from somewhere brings its own colours, and some are unreadable here.
    secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "theme", "themeVariables", "themeCSS", "darkMode", "fontFamily", "look"],
    // Short dates: long ones run into each other on a phone.
    gantt: { axisFormat: "%b %-d" },
    themeVariables: {
      background: l.bg, fontSize: l.size, fontFamily: l.font, primaryColor: l.box, secondaryColor: l.box, tertiaryColor: l.bg, mainBkg: l.box, primaryBorderColor: l.line, secondaryBorderColor: l.line, tertiaryBorderColor: l.line, nodeBorder: l.line, lineColor: l.edge, defaultLinkColor: l.edge, arrowheadColor: l.edge,
      edgeLabelBackground: l.bg, clusterBkg: l.bg, clusterBorder: l.line, flowchartEdgeLabelColor: l.text,
      ...words("primaryTextColor secondaryTextColor tertiaryTextColor textColor nodeTextColor titleColor actorTextColor signalTextColor labelTextColor loopTextColor noteTextColor taskTextColor taskTextDarkColor taskTextLightColor taskTextOutsideColor pieTitleTextColor pieSectionTextColor pieLegendTextColor classText commitLabelColor tagLabelColor stateLabelColor transitionLabelColor"),
      actorBkg: l.box, actorBorder: l.line, actorLineColor: l.line, signalColor: l.edge, labelBoxBkgColor: l.box, labelBoxBorderColor: l.line, activationBkgColor: l.box, activationBorderColor: l.edge, sequenceNumberColor: l.bg, noteBkgColor: l.note, noteBorderColor: l.line,
      sectionBkgColor: l.box, altSectionBkgColor: l.bg, sectionBkgColor2: l.box, taskBkgColor: l.tints[0], taskBorderColor: l.tones[0], activeTaskBkgColor: l.tints[1], activeTaskBorderColor: l.tones[1], doneTaskBkgColor: l.box, doneTaskBorderColor: l.line, critBkgColor: l.tints[4], critBorderColor: l.tones[4], gridColor: l.line, todayLineColor: l.tones[4],
      commitLabelBackground: l.bg, tagLabelBackground: l.box, tagLabelBorder: l.line, pieStrokeColor: l.bg, pieOuterStrokeColor: l.line, pieStrokeWidth: "2px", pieOuterStrokeWidth: "1px", pieOpacity: "1", pieTitleTextSize: l.size, pieSectionTextSize: l.size, pieLegendTextSize: l.size,
      ...each("pie", l.tints, 12, 1), ...each("cScale", l.tints, 12), ...each("cScaleInv", l.tones, 12), ...each("cScaleLabel", [l.text], 12), ...each("git", l.tones, 8), ...each("gitInv", l.tints, 8), ...each("gitBranchLabel", [l.bg], 8), ...each("fillType", l.tints, 8),
      rowOdd: l.bg, rowEven: l.box, seriesColorArray: l.tones, plotColorArray: l.tones,
    },
  };
}

/** A flow that goes sideways, turned to go down: a conversation has more room that way. Undefined: this is no such flow. */
export function onItsSide(text: string): string | undefined {
  const down = text.replace(/^((?:\s*%%.*\n|\s*\n|---\n[\s\S]*?\n---\n)*\s*(?:flowchart|graph)[ \t]+)(LR|RL)\b/, "$1TB");
  return down === text ? undefined : down;
}

const light = (hex: string) => { const full = hex.length < 6 ? hex.replace(/./g, "$&$&") : hex, [r, g, b] = [0, 2, 4].map((at) => { const c = parseInt(full.slice(at, at + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
/** A box with a colour of its own but none for its words gets black or white words, whichever has more contrast on it. Else a light box has light words on a dark page. */
export const readable = (text: string) => text.replace(/^([ \t]*(?:classDef|style)[ \t].*?\bfill:\s*#([0-9a-f]{6}|[0-9a-f]{3})\b.*?)(;?)[ \t]*$/gim, (line, start: string, hex: string, end: string) => (/[\s,]color:/i.test(line) ? line : `${start},color:${light(hex) > .179 ? "#111" : "#fff"}${end}`));
