/** What another service answered. `error` says why there is no newer answer: `value` is then the last good one, if there is one. */
export type Kept<T> = { value?: T; /** When it came. 0: never. */ at: number; error?: unknown };
type Slot<T> = Kept<T> & { asks?: Promise<Kept<T>> };

/**
 * Keeps the answers of another service. One counts for a minute, or for 5 seconds when you press Reload. When the service fails,
 * you get the last good answer with its time, not an empty place. Two devices that ask together make one request.
 */
export class Keep<T> {
  readonly #slots = new Map<string, Slot<T>>();
  readonly #max: number;
  constructor(max = 200) { this.#max = max; }
  /** What is here, however old, without a request. */
  peek(key: string): Kept<T> { const { value, at } = this.#slots.get(key) ?? { at: 0 }; return { value, at }; }
  async get(key: string, ask: () => Promise<T>, fresh = false): Promise<Kept<T>> {
    const slot: Slot<T> = this.#slots.get(key) ?? { at: 0 };
    if (slot.asks) return slot.asks;
    if (slot.value !== undefined && Date.now() - slot.at < (fresh ? 5_000 : 60_000)) return { value: slot.value, at: slot.at };
    this.#slots.delete(key); this.#slots.set(key, slot); // the latest goes last
    if (this.#slots.size > this.#max) this.#slots.delete(this.#slots.keys().next().value!);
    slot.asks = ask().then((value) => { slot.value = value; slot.at = Date.now(); return { value, at: slot.at }; }, (error: unknown) => ({ value: slot.value, at: slot.at, error })).finally(() => { slot.asks = undefined; });
    return slot.asks;
  }
  /** An answer that came with a change. A request that still runs is older, so it does not get this place back. */
  put(key: string, value: T): void { this.#slots.delete(key); this.#slots.set(key, { value, at: Date.now() }); }
  /** Forgets every answer whose name starts so. */
  drop(start: string): void { for (const key of [...this.#slots.keys()]) if (key.startsWith(start)) this.#slots.delete(key); }
}
