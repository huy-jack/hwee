/* A table from the text of a CSV or TSV file, as RFC 4180 describes it. Without the page, so the tests can use it. */

/** What stands between two cells. A computer that writes 1,5 for one and a half puts ";" there. */
export type Sign = "," | "\t" | ";";
export function signOf(path: string, text: string): Sign {
  if (/\.tsv$/i.test(path)) return "\t";
  const first = text.slice(0, text.search(/\n|$/)).replace(/"[^"]*"/g, ""), count = (sign: Sign) => first.split(sign).length;
  return count(";") > count(",") ? ";" : ",";
}
/** Where the text in quotes ends that starts at `from`, or -1. Two quotes together are one sign of the text. */
function endOf(text: string, from: number): number {
  let i = text.indexOf('"', from);
  while (i >= 0 && text[i + 1] === '"') i = text.indexOf('"', i + 2);
  return i;
}
/** `more`: the text goes on after these rows. */
export type Shown = { rows: string[][]; more: boolean };
/** The first `most` rows, or fewer: only so many that all their cells together are at most `cells`. */
export function rowsOf(text: string, sign: Sign, most: number, cells = Infinity): Shown {
  const rows: string[][] = [], next = new RegExp(`${sign}|\\r?\\n`, "g");
  let at = text.startsWith("\uFEFF") ? 1 : 0, closes = true; // a quote without an end is a sign like any other, or the rest of the file would be one cell
  while (at < text.length) {
    if (rows.length === most) return { rows, more: true };
    const row: string[] = [];
    for (let stop: string | undefined = sign; stop === sign; ) {
      const end = closes && text[at] === '"' ? endOf(text, at + 1) : -1;
      let cell = "";
      if (end >= 0) { cell = text.slice(at + 1, end).replaceAll('""', '"'); at = end + 1; } else if (text[at] === '"') closes = false;
      next.lastIndex = at;
      const found = next.exec(text);
      row.push(cell + text.slice(at, found?.index)); stop = found?.[0]; at = found ? next.lastIndex : text.length;
    }
    if ((cells -= row.length) < 0) return { rows, more: true };
    rows.push(row);
  }
  return { rows, more: false };
}
/** What the view shows of a table. One with very many columns shows fewer rows, or a phone would freeze. Null: not even one row, so it shows as text. */
export function tableOf(path: string, text: string): Shown | null {
  const shown = rowsOf(text, signOf(path, text), 1000, 50_000);
  return shown.rows.length ? shown : null;
}
