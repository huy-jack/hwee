/** Draws diagrams away from the page. It has no page to change, and a diagram that never ends can be stopped with it. */
import mermaid from "mermaid";
import { asked, onItsSide, readable, type Ask, type Said } from "./diagram.ts";

const home = self as unknown as { fonts: FontFaceSet; postMessage(said: Said): void; onmessage: (e: MessageEvent<Ask>) => void };
const ready = new Set<string>();

home.onmessage = async ({ data: { id, text, look, faces, width } }) => {
  try {
    // Before the first measure: a label that is measured in another font does not fit its box.
    for (const f of faces) if (!ready.has(f.key)) { const face = new FontFace(f.family, f.data, { weight: f.weight, unicodeRange: f.range }); await face.load(); home.fonts.add(face); ready.add(f.key); }
    mermaid.initialize({ ...asked(look), startOnLoad: false, securityLevel: "strict" });
    // A time plan fills the width it gets. Below this its dates run into each other, so on a phone it is drawn wider and shown smaller.
    const room = /^\s*gantt\b/m.test(text) ? Math.max(width, 600) : width;
    const draw = (source: string) => mermaid.render(`d${id}`, readable(source), { availableWidth: room });
    let best = await draw(text);
    const turned = best.width > width && onItsSide(text);
    if (turned) { const down = await draw(turned); if (down.width < best.width) best = down; }
    home.postMessage({ id, svg: best.svg, width: Math.ceil(best.width), height: Math.ceil(best.height) });
  } catch (e) {
    // A mistake in the text is always the same mistake. Anything else, such as a lost connection, can work the next time.
    const { message, code = "" } = e as Error & { code?: string };
    home.postMessage({ id, error: message, final: /^(SYNTAX|SEMANTIC|LIMIT|UNSUPPORTED_DIAGRAM)$/.test(code) });
  }
};
