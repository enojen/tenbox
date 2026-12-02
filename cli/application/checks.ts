import path from "node:path";
import { type CheckOutcome, type CheckResult, readCheckResult } from "../../domain/checks.ts";
import { elapsedMs } from "../infra/clock.ts";
import { files } from "../infra/files.ts";
import { log } from "../infra/log.ts";
import { type ShellResult, shell } from "../infra/shell.ts";

export const checks = { run, find };

interface CheckRequest {
  cwd: string;
  name: string;
  cmd: string;
  timeoutMs: number;
  logFile: string;
}

async function run(request: CheckRequest): Promise<CheckOutcome> {
  const { name, cmd, cwd, timeoutMs, logFile } = request;
  log(`tenbox check: ${name}: ${cmd}`);
  const started = performance.now();
  const first = await shell.run(cmd, { cwd, timeoutMs });
  const rerun = await rerunWhenFailed(request, first);
  const last = rerun ?? first;
  const exitCode = shell.exitCode(last);
  const durationMs = elapsedMs(started);
  const flaky = rerun !== null && exitCode === 0;
  log(`tenbox check: ${name}: exit ${exitCode}, flaky ${flaky} (${durationMs} ms)`);
  const output = rerun ? `${first.output}\n--- rerun ---\n${rerun.output}` : first.output;
  await files.write(logFile, output);
  return {
    name,
    cmd,
    exit_code: exitCode,
    duration_ms: durationMs,
    timed_out: last.timedOut,
    flaky,
    log: path.relative(cwd, logFile),
  };
}

function rerunWhenFailed(request: CheckRequest, first: ShellResult): Promise<ShellResult | null> {
  if (shell.exitCode(first) === 0) return Promise.resolve(null);
  log(`tenbox check: ${request.name}: failed, running it once more`);
  return shell.run(request.cmd, { cwd: request.cwd, timeoutMs: request.timeoutMs });
}

async function find(file: string): Promise<CheckResult | null> {
  const text = await files.read(file);
  return text === null ? null : readCheckResult(text, file);
}
