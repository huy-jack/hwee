/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/** Runs inside the page: everything a person can see or that code can read, as lines of text. */
export function capture(): string[] {
  const out: string[] = [], n = (x: number) => Math.round(x * 10) / 10;
  const walk = (e: Element, depth: number) => {
    if (e.matches("script, #root")) { for (const k of e.matches("#root") ? e.children : []) walk(k, depth); return; }
    const attrs = [...e.attributes].map((a) => [a.name, a.value.trim()]).filter(([k, v]) => !(k === "data-key" || (k === "class" && !v) || (k === "data-kind" && !v) || k === "value" && e.matches("input:not([type=radio], [type=checkbox])") || k === "checked" || k === "selected" || k === "style" && !v))
      .map(([k, v]) => (k === "class" ? [k, v.split(/\s+/).sort().join(" ")] : k === "style" ? [k, v.replace(/\s/g, "").replace(/;$/, "")] : k === "aria-valuenow" && e.matches("#review > .sep") ? [k, "any"] : [k, v.slice(0, 200)])).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}="${v}"`);
    const live: string[] = [];
    if (e instanceof HTMLInputElement) { live.push(`value=${JSON.stringify(e.value)}`); if (e.type === "checkbox" || e.type === "radio") live.push(`checked=${e.checked}`); }
    if (e instanceof HTMLTextAreaElement) live.push(`value=${JSON.stringify(e.value)}`, `caret=${e.selectionStart}-${e.selectionEnd}`);
    if (e instanceof HTMLSelectElement) live.push(`value=${JSON.stringify(e.value)}`);
    if (e.scrollTop) live.push(`scrollTop=${Math.round(e.scrollTop)}`);
    if (e.scrollLeft) live.push(`scrollLeft=${Math.round(e.scrollLeft)}`);
    if (e === document.activeElement && e !== document.body) live.push("FOCUS");
    const r = e.getBoundingClientRect();
    out.push(`${"  ".repeat(depth)}<${[e.localName, ...attrs, ...live].join(" ")}> [${n(r.x)} ${n(r.y)} ${n(r.width)} ${n(r.height)}]`);
    if (e.id === "side" && document.body.classList.contains("login")) return; // the same for the list behind the login
    if (e.localName === "dialog" && !(e as HTMLDialogElement).open) return; // what a closed window still holds is not on the screen
    if (e.localName === "textarea" || e.localName === "svg") { if (e.localName === "svg") out.push(`${"  ".repeat(depth + 1)}${e.innerHTML.replace(/\d*\.\d+/g, (x) => String(Number(x)))}`); return; }
    let text = "";
    const say = () => { if (text.trim() || (text && !text.includes("\n"))) out.push(`${"  ".repeat(depth + 1)}${JSON.stringify(text)}`); text = ""; };
    for (const k of e.childNodes) if (k.nodeType === 3) text += `${text && (k as Text).data && "¦"}${(k as Text).data}`; // two text nodes are drawn one by one, so they are a little wider than one
     else if (k.nodeType === 1) { say(); walk(k as Element, depth + 1); }
    if (e !== document.body) say();
  };
  out.push(`title ${document.title}`, `hash ${location.hash}`, `history ${history.length}`, `root style ${document.documentElement.getAttribute("style")?.replace(/\s/g, "") ?? ""}`, `root data ${JSON.stringify(Object.entries(document.documentElement.dataset).sort())}`, `bar ${[...document.querySelectorAll('meta[name="theme-color"]')].map((m) => (m as HTMLMetaElement).content)}`);
  walk(document.body, 0);
  out.push(...Object.entries(localStorage).map(([k, v]) => `storage ${k}=${v}`).sort());
  return out;
}
