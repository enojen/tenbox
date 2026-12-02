import type { CheckResult } from "./checks.ts";

export const PR_STATE = {
  created: "created",
  updated: "updated",
  merged: "merged",
  conflict: "conflict",
} as const;

export type PrState = (typeof PR_STATE)[keyof typeof PR_STATE];

export function prBody(results: CheckResult[]): string {
  if (results.length === 0) return "";
  const tiers = results.map((r) => `### ${r.tier} tier\n\n${r.summary}`).join("\n\n");
  return `## Checks\n\n${tiers}`;
}
