import { dockerError } from "../../domain/errors/docker.ts";
import { durations } from "../../domain/utils.ts";
import { type ProcessResult, processes } from "./processes.ts";

export const docker = { build, composeUp, composeDown, composeCopy, composeLogs };

const BUILD_TIMEOUT_MINUTES = 10;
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
  const result = await processes.run(["docker", "build", "-t", tag, "."], { cwd, timeoutMs });
  assertSucceeded("build", result);
}

async function composeUp(input: ComposeUpInput): Promise<void> {
  const { project, file, services = [] } = input;
  const timeoutMs = UP_TIMEOUT_MINUTES * durations.MS_PER_MINUTE;
  const cmd = ["docker", "compose", "-p", project, "-f", file, "up", "-d", "--wait", ...services];
  const result = await processes.run(cmd, { timeoutMs });
  assertSucceeded("compose up", result);
}

async function composeDown(project: string): Promise<void> {
  const result = await processes.run(["docker", "compose", "-p", project, "down", "-v"]);
  assertSucceeded("compose down", result);
}

interface ComposeCopyInput {
  project: string;
  service: string;
  from: string;
  to: string;
}

async function composeCopy(input: ComposeCopyInput): Promise<void> {
  const { project, service, from, to } = input;
  const result = await processes.run([
    "docker",
    "compose",
    "-p",
    project,
    "cp",
    `${service}:${from}`,
    to,
  ]);
  assertSucceeded("compose cp", result);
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

function assertSucceeded(subcommand: string, result: ProcessResult): void {
  if (result.exitCode === 0) return;
  const output = result.stderr.trim() || result.stdout.trim();
  const reason = output.split("\n").slice(-REASON_LINES).join("\n");
  throw dockerError(subcommand, reason || `exit ${result.exitCode}`);
}
