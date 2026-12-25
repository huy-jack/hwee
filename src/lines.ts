import { open, type FileHandle } from "node:fs/promises";

/* Saved conversations. A file has one line for each thing that happened, and it only grows. So a reader writes down what it found in a book, and goes on where it stopped. */

/** The place of one line in the file, in bytes: big parts are read again only when you open them. */
export type Ref = { at: number; size: number };
const STEP = 4_000_000, NEWLINE = 10;

export async function readAt(file: FileHandle, from: number, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  let got = 0;
  while (got < size) { const { bytesRead } = await file.read(buffer, got, size - got, from + got); if (!bytesRead) break; got += bytesRead; }
  return buffer.subarray(0, got);
}
type Take<B> = (book: B, line: Buffer, ref: Ref) => void;
/** Only the part that is new since the last time. A conversation can be 200 MB, so it never holds more than one part and one line. */
async function goOn<B extends { next: number }>(book: B, file: FileHandle, size: number, take: Take<B>): Promise<void> {
  let rest: Buffer[] = [], held = 0; // the start of a line that ends in a later part
  while (book.next + held < size) {
    const part = await readAt(file, book.next + held, Math.min(STEP, size - book.next - held));
    if (!part.length) return;
    let from = 0;
    for (let end = part.indexOf(NEWLINE); end >= 0; end = part.indexOf(NEWLINE, from)) {
      const line = rest.length ? Buffer.concat([...rest, part.subarray(from, end)]) : part.subarray(from, end), ref = { at: book.next, size: line.length };
      rest = []; held = 0; from = end + 1;
      book.next = ref.at + ref.size + 1;
      take(book, line, ref);
    }
    if (from < part.length) { rest.push(part.subarray(from)); held += part.length - from; }
  }
}
/** Gives the book of a file, with everything in it until now. It keeps the last `max` books. */
export function reader<B extends { next: number }>(empty: () => B, take: Take<B>, max = 30): (path: string) => Promise<B> {
  const books = new Map<string, Promise<B>>();
  // One read at a time for each file: the page can ask again before the first answer is there.
  return (path) => {
    const was = books.get(path), now = (async () => {
      let book = (await was?.catch(() => null)) ?? empty();
      const file = await open(path);
      try {
        const { size } = await file.stat();
        if (size < book.next) book = empty(); // another file with the same name
        await goOn(book, file, size, take);
        return book;
      } finally { await file.close(); }
    })();
    books.delete(path); books.set(path, now); // the latest goes last
    now.catch(() => { if (books.get(path) === now) books.delete(path); });
    if (books.size > max) books.delete(books.keys().next().value!);
    return now;
  };
}
