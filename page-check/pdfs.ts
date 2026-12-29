/** PDF files for the checks. Each one is made up, and made here: only the three pictures of a scanned page come from `test/`. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright-core";

const ROOT = join(import.meta.dirname, "..");
/** The objects of one file. An object is asked for by its number, so one can name another that comes later. */
class Pdf {
  objects: Buffer[] = [];
  /** Keeps a number for an object that comes later. */
  room(): number { return this.objects.push(Buffer.alloc(0)); }
  put(text: string, at = this.room()): number { this.objects[at - 1] = Buffer.from(text, "latin1"); return at; }
  stream(dict: string, data: Uint8Array, at?: number): number { return this.put(`<< ${dict} /Length ${data.length} >>\nstream\n${Buffer.from(data).toString("latin1")}\nendstream`, at); }
  /** What draws a page. */
  draw(ops: string): number { return this.stream("/Filter /FlateDecode", deflateSync(Buffer.from(ops, "latin1"))); }
  bytes(root: number, more = ""): Buffer {
    const parts = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")], at: number[] = []; let size = parts[0].length;
    this.objects.forEach((o, i) => { const all = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]); at.push(size); size += all.length; parts.push(all); });
    parts.push(Buffer.from(`xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${at.length + 1} /Root ${root} 0 R ${more} >>\nstartxref\n${size}\n%%EOF\n`));
    return Buffer.concat(parts);
  }
}
const A4 = [595, 842], string = (t: string) => `(${t.replace(/[\\()]/g, "\\$&")})`;
type Page = { ops: string; size?: number[]; /** More of its dictionary, such as links. */ more?: string; /** Else those of all pages. */ own?: string };
function put(pdf: Pdf, pages: Page[], resources: string, catalog = "", trailer = ""): Buffer {
  const tree = pdf.room(), kids = pages.map(({ ops, size = A4, more = "", own = resources }) => pdf.put(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${size.join(" ")}] /Resources << ${own} >> /Contents ${pdf.draw(ops)} 0 R ${more} >>`));
  pdf.put(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] >>`, tree);
  return pdf.bytes(pdf.put(`<< /Type /Catalog /Pages ${tree} 0 R ${catalog} >>`), trailer);
}
/** The two fonts that every reader must have by itself. Hwee brings its own copy. */
const PLAIN = "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> /B << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> >>";
const text = (font: string, size: number, x: number, y: number, words: string, grey = .13) => `BT ${grey} g /${font} ${size} Tf ${x} ${y} Td ${string(words)} Tj ET`;
const WORDS = ["The bakery sold more bread this month than in any month before.", "Most orders came on a phone, and most of them before nine o'clock.", "The new oven saves about forty minutes on each working day.", "Two drivers bring the bread to the shops in the north of the town.", "Next month there will be a stand at the market on every Saturday."];
/** A report with a chart, one short text on each page, and a link to the web on the first one. */
export function report(count = 4, links = ""): Buffer {
  const pdf = new Pdf();
  return put(pdf, Array.from({ length: count }, (_, n) => {
    const lines = Array.from({ length: 5 }, (_, i) => WORDS[(n + i) % WORDS.length]), bars = [42, 55, 48, 71, 66, 90].map((h, i) => `${i === 5 ? ".85 .35 .1" : ".35 .5 .75"} rg ${80 + i * 72} 330 46 ${h * 2} re f`);
    return { ops: [text("B", 26, 72, 740, n ? `Part ${n + 1}` : "Orange Bakery"), text("F", 14, 72, 712, `Report for November, page ${n + 1} of ${count}`, .4), ...lines.map((l, i) => text("F", 13, 72, 660 - i * 22, l)), ...bars, ".6 G 72 330 m 520 330 l S", ...["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"].map((m, i) => text("F", 11, 90 + i * 72, 314, m, .35)), text("F", 11, 72, 250, "Loaves sold, in hundreds. See https://example.com/bakery for all numbers.", .3)].join("\n"), ...(n === 0 && links && { more: `/Annots [${links}]` }) };
  }), PLAIN);
}

const hex = (n: number) => n.toString(16).padStart(4, "0");
export const VIET = ["Tiệm bánh đã bán được nhiều ổ bánh mì hơn mọi tháng trước.", "Phần lớn đơn hàng đến từ điện thoại, và đến trước chín giờ sáng.", "Lò nướng mới giúp tiết kiệm khoảng bốn mươi phút mỗi ngày.", "Hai tài xế chở bánh đến các cửa hàng ở phía bắc thị trấn.", "Tháng tới sẽ có thêm một quầy ở chợ vào mỗi thứ bảy."];
/** A book in Vietnamese, printed by Chromium with a font of Hwee in it. The number of its page is large on each one. */
export async function book(count = 300): Promise<Buffer> {
  const font = (name: string) => `@font-face { font-family: V; src: url(data:font/woff2;base64,${readFileSync(join(ROOT, `public/fonts/be-vietnam-400${name}.woff2`)).toString("base64")}); ${name ? "unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;" : ""} }`;
  const browser = await chromium.launch(), page = await browser.newPage();
  await page.setContent(`<style>${font("")} ${font("-vi")} @page { size: A4; margin: 60px 72px; } body { margin: 0; font: 15px/1.7 V; } h1 { font-size: 34px; font-weight: 400; } section { break-after: page; } section:last-child { break-after: auto; }</style>${Array.from({ length: count }, (_, n) => `<section><h1>Trang ${n + 1}</h1>${Array.from({ length: 5 }, (_, i) => `<p>${Array.from({ length: 4 }, (_, k) => VIET[(n + i + k) % VIET.length]).join(" ")}</p>`).join("")}</section>`).join("")}`);
  await page.evaluate(() => document.fonts.ready);
  const bytes = await page.pdf({ preferCSSPageSize: true }); await browser.close();
  return bytes;
}

/** A page that is one picture. */
const KINDS = { jpg: "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode", jp2: "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /JPXDecode", jb2: "/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode" };
export function scan(kind: keyof typeof KINDS): Buffer {
  const pdf = new Pdf(), [w, h] = kind === "jb2" ? [1240, 1754] : [620, 877], picture = pdf.stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} ${KINDS[kind]}`, readFileSync(join(ROOT, `test/scan.${kind}`)));
  return put(pdf, [{ ops: `q 595 0 0 842 0 0 cm /P Do Q` }], `/XObject << /P ${picture} 0 R >>`);
}
/** Its letters come from the tables that a reader must bring, and its font is not in it. */
export function japanese(): Buffer {
  const pdf = new Pdf(), one = pdf.put("<< /Type /Font /Subtype /CIDFontType0 /BaseFont /KozMinPro-Regular /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 4 >> /DW 1000 /FontDescriptor << /Type /FontDescriptor /FontName /KozMinPro-Regular /Flags 4 /FontBBox [0 -120 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >> >>");
  return put(pdf, [{ ops: `BT /J 40 Tf 72 700 Td <${[..."日本語のパン"].map((l) => hex(l.codePointAt(0)!)).join("")}> Tj ET` }], `/Font << /J << /Type /Font /Subtype /Type0 /BaseFont /KozMinPro-Regular /Encoding /UniJIS-UTF16-H /DescendantFonts [${one} 0 R] >> >>`);
}
/** Nobody knows its password. */
export function locked(): Buffer {
  const pdf = new Pdf(), some = (n: number) => `<${Buffer.from(Array.from({ length: 32 }, (_, i) => (i * n + 7) % 256)).toString("hex")}>`;
  return put(pdf, [{ ops: text("F", 20, 72, 700, "x") }], PLAIN, "", `/ID [${some(3)} ${some(3)}] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O ${some(5)} /U ${some(11)} >>`);
}
export const broken = (): Buffer => Buffer.from("%PDF-1.7\nThis file ended too early.\n");
/** It opens, but the page that it promises is not there. */
export const noPage = (): Buffer => { const pdf = new Pdf(), tree = pdf.room(); pdf.put(`<< /Type /Pages /Count 1 /Kids [99 0 R] >>`, tree); return pdf.bytes(pdf.put(`<< /Type /Catalog /Pages ${tree} 0 R >>`)); };
/** One page as large as you say, in points. */
export const plan = (size: number[]): Buffer => put(new Pdf(), [{ size, ops: [`.2 .4 .7 RG ${size[0] / 200} w ${Array.from({ length: 9 }, (_, i) => `${(size[0] * (i + 1)) / 10} 0 m ${(size[0] * (i + 1)) / 10} ${size[1]} l S 0 ${(size[1] * (i + 1)) / 10} m ${size[0]} ${(size[1] * (i + 1)) / 10} l S`).join(" ")}`, text("B", size[0] / 12, size[0] / 10, size[1] * .8, "Ground floor")].join("\n") }], PLAIN);
/** Page 1 is small. Each other page has a picture that cannot be made smaller, so the file has about this many bytes. */
export function heavy(bytes: number): Buffer {
  const pdf = new Pdf(), side = 1000, count = Math.round(bytes / (side * side * 3)), pictures = Array.from({ length: count }, (_, n) => { let x = n + 1; const data = Buffer.alloc(side * side * 3); for (let i = 0; i < data.length; i += 4) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; data.writeInt32LE(x, i); } return pdf.stream(`/Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceRGB /BitsPerComponent 8`, data); });
  return put(pdf, [{ ops: text("B", 30, 72, 700, "The first page") }, ...pictures.map((p, n) => ({ own: `${PLAIN} /XObject << /P ${p} 0 R >>`, ops: `q 400 0 0 400 90 200 cm /P Do Q ${text("B", 30, 72, 700, `Picture ${n + 1}`)}` }))], PLAIN);
}
/** A small file with a picture that is one work of many seconds, in which a worker hears nothing: the colour of each point is computed by a program in the file. */
export function slow(side = 3_000): Buffer {
  const pdf = new Pdf(), points = Buffer.alloc(side * side * 2); for (let i = 0; i < side * side; i++) { points[i * 2] = i % side; points[i * 2 + 1] = i / side; }
  const program = pdf.stream("/FunctionType 4 /Domain [0 1 0 1] /Range [0 1]", Buffer.from(`{ ${"exch 360 mul sin abs exch 360 mul cos abs ".repeat(20)} mul }`)), picture = pdf.stream(`/Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace [/DeviceN [/One /Two] /DeviceGray ${program} 0 R] /BitsPerComponent 8 /Filter /FlateDecode`, deflateSync(points));
  return put(pdf, [{ ops: "q 500 0 0 500 40 200 cm /P Do Q" }], `/XObject << /P ${picture} 0 R >>`);
}
/** Everything in it wants to do something: scripts at the start and on a page, fields and a button that send a form, links of many kinds, a file inside, a sound. */
export function active(home: string): Buffer {
  const pdf = new Pdf(), kept = pdf.stream("/Type /EmbeddedFile /Subtype /text#2Fhtml", Buffer.from("<script>parent.ran = 1</script>")), file = pdf.put(`<< /Type /Filespec /F (inside.html) /UF (inside.html) /EF << /F ${kept} 0 R >> >>`), sound = pdf.put(`<< /Type /Filespec /F (a.wav) /UF (a.wav) /EF << /F ${pdf.stream("/Type /EmbeddedFile /Subtype /audio#2Fwav", Buffer.from("RIFF"))} 0 R >> >>`);
  const js = (code: string) => `<< /S /JavaScript /JS ${string(code)} >>`, runs = js("app.alert('it ran'); this.submitForm('https://example.com/js'); this.getField('name').value = 'it ran';"), box = (n: number) => `/Rect [72 ${700 - n * 40} 320 ${730 - n * 40}]`;
  const link = (n: number, action: string) => `<< /Type /Annot /Subtype /Link ${box(n)} /Border [0 0 1] /A ${action} >>`, uri = (to: string) => `<< /S /URI /URI ${string(to)} >>`;
  const field = pdf.put(`<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (A name) /DA (/F 14 Tf 0 g) ${box(0)} /F 4 /AA << /K ${runs} /Fo ${runs} >> >>`), tick = pdf.put(`<< /Type /Annot /Subtype /Widget /FT /Btn /T (tick) ${box(1)} /F 4 /A ${runs} >>`), send = pdf.put(`<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (send) ${box(2)} /F 4 /MK << /CA (Send) >> /A << /S /SubmitForm /F << /FS /URL /F (${home}/api/taken) >> >> >>`);
  const all = [`${field} 0 R`, `${tick} 0 R`, `${send} 0 R`, link(3, uri("https://example.com/fine")), link(4, uri("mailto:a@example.com")), link(5, uri("ftp://example.com/x")), link(6, uri("javascript:parent.ran=1")), link(7, uri("tel:123")), link(8, runs), link(9, `<< /S /Launch /F (/bin/sh) >>`), link(10, `<< /S /GoToE /T << /R /C /N (inside) >> >>`),
    `<< /Type /Annot /Subtype /FileAttachment ${box(11)} /FS ${file} 0 R /Name /Paperclip >>`, `<< /Type /Annot /Subtype /Screen ${box(12)} /A << /S /Rendition /OP 0 /R << /S /MR /C << /S /MCD /CT (audio/wav) /D ${sound} 0 R >> >> >> >>`, `<< /Type /Annot /Subtype /Text ${box(13)} /Contents (A note) /Name /Note >>`, `<< /Type /Annot /Subtype /Link ${box(14)} /Border [0 0 1] /Dest [1 /XYZ 0 842 0] >>`];
  return put(pdf, [{ ops: text("B", 20, 72, 780, "Everything here is quiet"), more: `/Annots [${all.join(" ")}] /AA << /O ${runs} >>` }, { ops: text("B", 30, 72, 700, "The second page") }], PLAIN, `/OpenAction ${runs} /AA << /WC ${runs} >> /AcroForm << /Fields [${field} 0 R ${tick} 0 R ${send} 0 R] /DR << ${PLAIN} >> /DA (/F 14 Tf 0 g) >> /Names << /JavaScript << /Names [(a) ${runs}] >> /EmbeddedFiles << /Names [(inside) ${file} 0 R] >> >>`);
}
