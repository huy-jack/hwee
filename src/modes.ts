import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";

export const MODES = ["default", "acceptEdits", "plan", "auto"] as const;
export type Mode = (typeof MODES)[number];
export const EFFORTS: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];
