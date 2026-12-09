import { dockerError } from "../../domain/errors/docker.ts";
import { durations } from "../../domain/utils.ts";
import { type ProcessResult, processes } from "./processes.ts";

export const docker = { build, composeUp, composeDown, composePort, composeLogs };

const BUILD_TIMEOUT_MINUTES = 45;
const BUILD_SILENCE_MINUTES = 10;
const UP_TIMEOUT_MINUTES = 5;
const REASON_LINES = 10;

interface BuildInput {
  cwd: string;
  tag: string;
}

interface ComposeUpInput {
  project: string;
  file: string;
  services?: string[];
}

async function build(input: BuildInput): Promise<void> {
  const { cwd, tag } = input;
  const timeoutMs = BUILD_TIMEOUT_MINUTES * durations.MS_PER_MINUTE;
  const silenceTimeoutMs = BUILD_SILENCE_MINUTES * durations.MS_PER_MINUTE;
  const cmd = ["docker", "build", "-t", tag, "."];
  const result = await processes.run(cmd, { cwd, timeoutMs, silenceTimeoutMs });
  assertInTime({
    subcommand: "build",
    result,
    minutes: BUILD_TIMEOUT_MINUTES,
    silenceMinutes: BUILD_SILENCE_MINUTES,
  });
  assertSucceeded("build", result);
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

interface ComposePortInput {
  project: string;
  service: string;
  port: string;
}

async function composePort(input: ComposePortInput): Promise<string> {
  const { project, service, port } = input;
  const result = await processes.run(["docker", "compose", "-p", project, "port", service, port]);
  assertSucceeded("compose port", result);
  return result.stdout.trim();
}

interface ComposeLogsInput {
  project: string;
  since: string | undefined;
}

async function composeLogs(input: ComposeLogsInput): Promise<string> {
  const { project, since } = input;
  const sinceArgs = since === undefined ? [] : ["--since", since];
  const cmd = ["docker", "compose", "-p", project, "logs", "--no-log-prefix", ...sinceArgs];
  const result = await processes.run(cmd);
  assertSucceeded("compose logs", result);
  return result.stdout;
}

interface TimedRun {
  subcommand: string;
  result: ProcessResult;
  minutes: number;
  silenceMinutes?: number;
}

function assertInTime(run: TimedRun): void {
  const { subcommand, result } = run;
  if (!result.timedOut) return;
  throw dockerError(subcommand, `${stoppedReason(run)}; the last lines:\n${lastLines(result)}`);
}

function stoppedReason(run: TimedRun): string {
  if (run.result.silenceTimedOut) {
    return `printed nothing for ${run.silenceMinutes} minutes, its silence limit`;
  }
  return `stopped after ${run.minutes} minutes, its time limit`;
}

function assertSucceeded(subcommand: string, result: ProcessResult): void {
  if (result.exitCode === 0) return;
  throw dockerError(subcommand, lastLines(result) || `exit ${result.exitCode}`);
}

function lastLines(result: ProcessResult): string {
  const output = result.stderr.trim() || result.stdout.trim();
  return output.split("\n").slice(-REASON_LINES).join("\n");
}
