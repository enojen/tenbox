import { z } from "zod";
import { badFileError } from "./errors/index.ts";
import { jsons } from "./utils.ts";

export const CHECK_TIER = { fast: "fast", full: "full" } as const;

export const CHECK_TIERS = Object.values(CHECK_TIER);

export type CheckTier = (typeof CHECK_TIER)[keyof typeof CHECK_TIER];

const CheckOutcomeSchema = z.object({
  name: z.string(),
  cmd: z.string(),
  exit_code: z.number(),
  duration_ms: z.number(),
  timed_out: z.boolean(),
  flaky: z.boolean(),
  log: z.string(),
});

const CheckResultSchema = z.object({
  ok: z.boolean(),
  task: z.string(),
  worktree: z.string(),
  commit: z.string(),
  checks: z.array(CheckOutcomeSchema),
  summary: z.string(),
  file: z.string(),
  tier: z.enum(CHECK_TIERS),
});

export type CheckOutcome = z.infer<typeof CheckOutcomeSchema>;
export type CheckResult = z.infer<typeof CheckResultSchema>;

export function readCheckResult(text: string, file: string): CheckResult {
  const result = jsons.check(CheckResultSchema, text);
  if (!result.ok) throw badFileError(file, result.issues);
  return result.value;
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
