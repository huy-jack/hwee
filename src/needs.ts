import type { Listed } from "./asking.ts";

/** It asks for something, or its last answer ends with a question and you wrote nothing after it. The page and the number on the icon count with the same rule. */
export const needsYou = (s: Listed) => s.status === "needs-you" || (s.asks === true && s.status === "idle");
