import type { SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";

/*
 * Why a session cannot go on. Only from the fields that Claude Code gives, never from the words of a message: those change.
 * An open session gets a message of the SDK, a stopped one has the same message as its last saved line.
 */
export type Stop = {
  /** "limit": one that does not say which. */ why: "fiveHour" | "week" | "model" | "plan" | "login" | "limit";
  /** In ms. Null: not known, or it has no end of its own. */ resets: number | null;
  /** The one whose limit is used up. */ model?: string;
  /** What Claude Code said. */ text: string;
  /** Claude Code waits for the reset, and tries again by itself. */ waits?: true;
};
const LIMITS: Record<string, Pick<Stop, "why" | "model">> = { five_hour: { why: "fiveHour" }, seven_day: { why: "week" }, seven_day_overage_included: { why: "week" }, seven_day_opus: { why: "model", model: "Opus" }, seven_day_sonnet: { why: "model", model: "Sonnet" } };
const PLAN = new Set(["oauth_org_not_allowed", "billing_error", "account_on_hold", "verification_required"]);
const limitOf = (type: unknown): Pick<Stop, "why" | "model"> => (typeof type === "string" && Object.hasOwn(LIMITS, type) ? LIMITS[type] : { why: "limit" });
const inMs = (seconds: unknown) => (typeof seconds === "number" && seconds > 0 ? seconds * 1000 : null);
/** An answer in the conversation itself, and not one of a subagent. */
const isMain = (m: any): boolean => m?.type === "assistant" && !m.isSidechain && !m.parent_tool_use_id;
const partsOf = (m: any): any[] => (Array.isArray(m.message?.content) ? m.message.content : []);

/** Null: no refusal, or one that ends by itself, such as a busy server. `last` is the last news about the limits: an open session gets it before the message. */
export function stopOf(m: any, last?: SDKRateLimitInfo | null): Stop | null {
  if (!isMain(m) || typeof m.error !== "string") return null;
  const text = partsOf(m).map((b) => (b?.type === "text" ? b.text : "")).join("\n").trim().slice(0, 600);
  // With 403 the login is good, but this account may not.
  if (PLAN.has(m.error) || (m.error === "authentication_failed" && m.apiErrorStatus === 403)) return { why: "plan", resets: null, text };
  if (m.error === "authentication_failed") return { why: "login", resets: null, text };
  if (m.error !== "rate_limit") return null;
  const info = m.quotaLimits ?? (last?.status === "rejected" ? last : null), named = m.apiErrorParams?.limit_kind === "model" && typeof m.apiErrorParams.limit_model === "string" ? { why: "model" as const, model: m.apiErrorParams.limit_model.slice(0, 40) } : null;
  return { ...(named ?? limitOf(info?.rateLimitType)), resets: inMs(info?.resetsAt), text };
}
/** Claude Code did not give up: it waits for the reset. */
export function stopOfRetry(m: any): Stop | null {
  return m?.usage_limit ? { ...limitOf(m.usage_limit.rate_limit_type), resets: inMs(m.usage_limit.resets_at), text: "", waits: true } : null;
}
/** Claude Code writes the second one itself when a turn ends without an answer. */
const isText = (t: unknown) => typeof t === "string" && t.trim() !== "" && t !== "No response requested.";
/** Proves that this account can go on: Claude itself wrote text, or called a tool. */
export const isGood = (m: any): boolean => isMain(m) && !m.error && !m.isApiErrorMessage && m.message?.model !== "<synthetic>" && partsOf(m).some((b) => b?.type === "tool_use" || (b?.type === "text" && isText(b.text)));
/** Where these lines of a conversation end. */
export function stopIn(lines: any[]): Stop | null {
  const last = lines.findLast((l) => isMain(l) && (l.error || l.isApiErrorMessage || isGood(l)));
  return last ? stopOf(last) : null;
}
