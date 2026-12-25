/**
 * The page gives each message a key of its own, and sends the same key when it has to send that message again. So a message whose answer got lost on the way goes to Claude once.
 * Only in memory: after a restart of this service in the middle of a send, the second one is new.
 */
export type Answer = { status: number; headers: Record<string, string>; body: Buffer };
/** Longer than the page keeps a key. */
const KEEP = 60 * 60_000, MAX = 500;
const known = new Map<string, { at: number; answer: Promise<Answer> }>();

export const isKey = (key: unknown): key is string => typeof key === "string" && /^[\w-]{16,64}$/.test(key);
/** Two with one key at the same time get the one answer. What did not work is forgotten, so the next one tries again. */
export function once(key: string, run: () => Promise<Answer>, now = Date.now()): Promise<Answer> {
  const was = known.get(key);
  if (was && now - was.at < KEEP) return was.answer;
  const one = { at: now, answer: run() }, forget = () => { if (known.get(key) === one) known.delete(key); };
  known.delete(key); known.set(key, one);
  for (const [k, { at }] of known) { if (known.size <= MAX && now - at < KEEP) break; known.delete(k); } // the oldest is the first
  one.answer.then((a) => { if (a.status < 200 || a.status > 299) forget(); }, forget);
  return one.answer;
}
