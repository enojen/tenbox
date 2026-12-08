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
  sha: string;
  checks: CheckOutcome[];
  summary: string;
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

const OUTPUT_LINES_PER_CHECK = 200;
const BYTES_PER_KIB = 1024;
const OUTPUT_KIB = 32;
const OUTPUT_BYTES = OUTPUT_KIB * BYTES_PER_KIB;

export interface FailedCheckText {
  name: string;
  exit_code: number;
  text: string;
}

export function failedOutput(failed: FailedCheckText[]): string {
  const parts = failed.map(
    (check) => `check ${check.name}: exit ${check.exit_code}\n${lastLines(check.text)}`,
  );
  return lastBytes(parts.join("\n\n"));
}

function lastLines(text: string): string {
  return text.trimEnd().split("\n").slice(-OUTPUT_LINES_PER_CHECK).join("\n");
}

function lastBytes(text: string): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= OUTPUT_BYTES) return text;
  return new TextDecoder().decode(bytes.slice(-OUTPUT_BYTES)).replace(/^\uFFFD+/, "");
}
