/** Of a long output the start and the end stay: what a command says last is most of the time why it failed. */
const HEAD = 10_000, TAIL = 20_000;

const gap = (n: number) => `\n… (${n.toLocaleString("en")} characters are left out here) …\n`;
/** The start and the end of a long text. */
export const ends = (text: string, head = HEAD, tail = TAIL): string => (text.length <= head + tail ? text : `${text.slice(0, head)}${gap(text.length - head - tail)}${text.slice(-tail)}`.toWellFormed());
/** Collects an output of any length, and keeps only its start and its end. */
export class Output {
  #head = ""; #tail = ""; #left = 0;
  add(part: string): void {
    const room = HEAD - this.#head.length;
    if (room > 0) { this.#head += part.slice(0, room); part = part.slice(room); }
    this.#tail += part;
    if (this.#tail.length > 2 * TAIL) this.#cut(); // not at each part: that would copy all of it each time
  }
  #cut(): void { const over = this.#tail.length - TAIL; if (over > 0) { this.#left += over; this.#tail = this.#tail.slice(over); } }
  // A cut can go through the middle of a sign, and half a sign is not accepted by Claude.
  get text(): string { this.#cut(); return `${this.#head}${this.#left ? gap(this.#left) : ""}${this.#tail}`.toWellFormed(); }
}
