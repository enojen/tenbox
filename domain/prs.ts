import type { TaskId } from "./ids.ts";
import type { CheckTier } from "./manifests.ts";

/** What `tenbox pr` did with the PR, or why it left the branch alone. */
export const PR_STATE = {
  created: "created",
  updated: "updated",
  merged: "merged",
  conflict: "conflict",
} as const;

export type PrState = (typeof PR_STATE)[keyof typeof PR_STATE];

/** `<id> · <title>`, or just the id when the task has no title. */
export function prTitle(id: TaskId, title: string | null): string {
  return title ? `${id} · ${title}` : id;
}

/** The summary of one tier's checks, as `checks.json` and `checks-full.json` keep it. */
export interface TierSummary {
  tier: CheckTier;
  summary: string;
}

/** The summary of each tier; empty when no check ran. */
export function prBody(tiers: TierSummary[]): string {
  if (tiers.length === 0) return "";
  const checks = tiers.map((t) => `### ${t.tier} tier\n\n${t.summary}`).join("\n\n");
  return `## Checks\n\n${checks}`;
}

/** What the CI checks of a PR add up to; `none` is a PR with no checks reported. */
export const CI_STATE = { pass: "pass", fail: "fail", pending: "pending", none: "none" } as const;

export type CiState = (typeof CI_STATE)[keyof typeof CI_STATE];

/** One line of `gh pr checks`: the state is gh's word (pass, fail, pending, skipping, cancel). */
export interface CiCheck {
  name: string;
  state: string;
  time: string;
  url: string;
}

/** The tab-separated output of `gh pr checks`: name, state, time, url; extra columns are ignored. */
export function parseCiChecks(stdout: string): CiCheck[] {
  return stdout
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => {
      const [name = "", state = "", time = "", url = ""] = l.split("\t");
      return { name, state, time, url };
    });
}

const FAILED_CI = new Set(["fail", "cancel"]);

/** `fail` when any check failed or was cancelled, else `pending` when any is, else `pass`. */
export function ciState(checks: CiCheck[]): CiState {
  if (checks.length === 0) return CI_STATE.none;
  if (checks.some((c) => FAILED_CI.has(c.state))) return CI_STATE.fail;
  if (checks.some((c) => c.state === CI_STATE.pending)) return CI_STATE.pending;
  return CI_STATE.pass;
}
