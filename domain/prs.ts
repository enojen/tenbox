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

export const CI_STATE = { pass: "pass", fail: "fail", pending: "pending", none: "none" } as const;

export type CiState = (typeof CI_STATE)[keyof typeof CI_STATE];

const GH_CHECK_STATE = { pending: "pending", fail: "fail", cancel: "cancel" } as const;

export interface CiCheck {
  name: string;
  state: string;
  time: string;
  url: string;
}

const FAILED_CI = new Set<string>([GH_CHECK_STATE.fail, GH_CHECK_STATE.cancel]);

export function ciState(checks: CiCheck[]): CiState {
  if (checks.length === 0) return CI_STATE.none;
  if (checks.some((c) => FAILED_CI.has(c.state))) return CI_STATE.fail;
  if (checks.some((c) => c.state === GH_CHECK_STATE.pending)) return CI_STATE.pending;
  return CI_STATE.pass;
}
