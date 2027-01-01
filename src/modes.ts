import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";

export const MODES = ["default", "acceptEdits", "plan", "auto"] as const;
export type Mode = (typeof MODES)[number];
export const EFFORTS: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

/** Codex publishes the subset for each model with model/list. */
export const CODEX_EFFORTS = [...EFFORTS, "none", "minimal", "ultra", "persistent"] as const;
export type Effort = (typeof CODEX_EFFORTS)[number];
