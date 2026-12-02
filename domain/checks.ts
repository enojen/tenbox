export const CHECK_TIER = { fast: "fast", full: "full" } as const;

export const CHECK_TIERS = Object.values(CHECK_TIER);

export type CheckTier = (typeof CHECK_TIER)[keyof typeof CHECK_TIER];

export interface CheckOutcome {
  name: string;
  command: string;
  exit_code: number;
  duration_ms: number;
  timed_out: boolean;
  flaky: boolean;
  log: string;
}

export interface CheckResult {
  ok: boolean;
  task: string;
  task_worktree: string;
  commit: string;
  checks: CheckOutcome[];
  summary: string;
  file: string;
  tier: CheckTier;
}

export function hasFailed(outcome: CheckOutcome): boolean {
  return outcome.exit_code !== 0;
}

export function summarizeChecks(outcomes: CheckOutcome[]): string {
  const failing = outcomes.filter(hasFailed);
  const flaky = outcomes.filter((outcome) => outcome.flaky).map(describeFlaky);
  const head =
    failing.length === 0 ? [`all ${outcomes.length} check(s) pass`] : failing.map(describeFailed);
  return [...head, ...flaky].join("\n");
}

function describeFailed(outcome: CheckOutcome): string {
  const reason = outcome.timed_out ? "timed out" : `failed with exit ${outcome.exit_code}`;
  return `${outcome.name}: ${reason}, log ${outcome.log}`;
}

function describeFlaky(outcome: CheckOutcome): string {
  return `${outcome.name}: flaky, failed and then passed on the rerun, log ${outcome.log}`;
}
