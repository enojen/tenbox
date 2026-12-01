import { z } from "zod";
import { badFileError } from "./errors/index.ts";
import { BaselineSourceSchema } from "./failures.ts";
import { jsons } from "./utils.ts";

export const CHECK_TIER = { fast: "fast", full: "full" } as const;

export const CHECK_TIERS = Object.values(CHECK_TIER);

export type CheckTier = (typeof CHECK_TIER)[keyof typeof CHECK_TIER];

const BaselineSummarySchema = z.object({
  sha: z.string(),
  source: BaselineSourceSchema,
  failures: z.number(),
});

const CheckOutcomeSchema = z.object({
  name: z.string(),
  cmd: z.string(),
  exit_code: z.number(),
  duration_ms: z.number(),
  timed_out: z.boolean(),
  failures: z.number(),
  new_failures: z.array(z.string()),
  flaky: z.array(z.string()),
  fixed: z.array(z.string()),
  baseline: BaselineSummarySchema,
  log: z.string(),
});

const BaseInfoSchema = z.object({ ref: z.string(), sha: z.string() });

const CheckResultSchema = z.object({
  ok: z.boolean(),
  task: z.string(),
  worktree: z.string(),
  commit: z.string(),
  base: BaseInfoSchema,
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

export function hasNewFailures(outcome: CheckOutcome): boolean {
  return outcome.new_failures.length > 0;
}

export function summarizeChecks(outcomes: CheckOutcome[]): string {
  const failing = outcomes.filter(hasNewFailures);
  const flaky = outcomes.filter((outcome) => outcome.flaky.length > 0).map(describeFlaky);
  const head =
    failing.length === 0
      ? [`all ${outcomes.length} check(s) pass with no new failures`]
      : failing.map(describeNewFailures);
  return [...head, ...flaky].join("\n");
}

function describeNewFailures(outcome: CheckOutcome): string {
  const lines = outcome.new_failures.map((line) => `  ${line}`).join("\n");
  return `${outcome.name}: ${outcome.new_failures.length} new failure(s)\n${lines}`;
}

function describeFlaky(outcome: CheckOutcome): string {
  const lines = outcome.flaky.map((line) => `  ${line}`).join("\n");
  return `${outcome.name}: ${outcome.flaky.length} flaky (failed in one of the two runs)\n${lines}`;
}
