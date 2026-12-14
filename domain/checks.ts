export const CHECK_TIER = { fast: "fast", full: "full" } as const;

export const CHECK_TIERS = Object.values(CHECK_TIER);

export type CheckTier = (typeof CHECK_TIER)[keyof typeof CHECK_TIER];

export interface CheckOutcome {
  name: string;
  command: string;
  exit_code: number;
  rerun_exit_code: number | null;
  duration_ms: number;
  timed_out: boolean;
  log: string;
  output: string;
}

export type PrintedCheck = Omit<CheckOutcome, "output">;

export interface JudgedCheck {
  ok: boolean;
  summary: string;
}

export interface CheckResult extends JudgedCheck {
  task: string;
  task_worktree: string;
  sha: string;
  checks: PrintedCheck[];
  tier: CheckTier;
}

export function printedCheck(outcome: CheckOutcome): PrintedCheck {
  const { output: _output, ...printed } = outcome;
  return printed;
}

const BYTES_PER_KIB = 1024;
const OUTPUT_KIB = 64;
const OUTPUT_BYTES = OUTPUT_KIB * BYTES_PER_KIB;

export function outputEnd(text: string): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= OUTPUT_BYTES) return text;
  return new TextDecoder().decode(bytes.slice(-OUTPUT_BYTES)).replace(/^\uFFFD+/, "");
}
