import { dockerError } from "../../domain/errors/docker.ts";
import { durations } from "../../domain/utils.ts";
import { type ProcessResult, processes } from "./processes.ts";

export const docker = { composeUp, composeDown };

const UP_TIMEOUT_MINUTES = 5;
const REASON_LINES = 10;

interface ComposeUpInput {
  project: string;
  file: string;
  services?: string[];
}

async function composeUp(input: ComposeUpInput): Promise<void> {
  const { project, file, services = [] } = input;
  const timeoutMs = UP_TIMEOUT_MINUTES * durations.MS_PER_MINUTE;
  const cmd = ["docker", "compose", "-p", project, "-f", file, "up", "-d", "--wait", ...services];
  const result = await processes.run(cmd, { timeoutMs });
  assertInTime({ subcommand: "compose up", result, minutes: UP_TIMEOUT_MINUTES });
  assertSucceeded("compose up", result);
}

async function composeDown(project: string): Promise<void> {
  const result = await processes.run(["docker", "compose", "-p", project, "down", "-v"]);
  assertSucceeded("compose down", result);
}

interface TimedRun {
  subcommand: string;
  result: ProcessResult;
  minutes: number;
}

function assertInTime(run: TimedRun): void {
  const { subcommand, result } = run;
  if (!result.timedOut) return;
  throw dockerError(
    subcommand,
    `stopped after ${run.minutes} minutes, its time limit; the last lines:\n${lastLines(result)}`,
  );
}

function assertSucceeded(subcommand: string, result: ProcessResult): void {
  if (result.exitCode === 0) return;
  throw dockerError(subcommand, lastLines(result) || `exit ${result.exitCode}`);
}

function lastLines(result: ProcessResult): string {
  const output = result.stderr.trim() || result.stdout.trim();
  return output.split("\n").slice(-REASON_LINES).join("\n");
}
