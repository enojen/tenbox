import path from "node:path";
import type { CheckOutcome } from "../../domain/checks.ts";
import { elapsedMs } from "../infra/clock.ts";
import { files } from "../infra/files.ts";
import { log } from "../infra/log.ts";
import { type ShellResult, shell } from "../infra/shell.ts";

export const checks = { run };

interface CheckRequest {
  cwd: string;
  logBase: string;
  name: string;
  command: string;
  timeoutMs: number;
  logFile: string;
}

async function run(request: CheckRequest): Promise<CheckOutcome> {
  const { name, command, cwd, logBase, timeoutMs, logFile } = request;
  log(`tenbox check: ${name}: ${command}`);
  const started = performance.now();
  const first = await shell.run(command, { cwd, timeoutMs });
  const rerun = await rerunWhenFailed(request, first);
  const last = rerun ?? first;
  const { exitCode } = last;
  const durationMs = elapsedMs(started);
  const flaky = rerun !== null && exitCode === 0;
  log(`tenbox check: ${name}: exit ${exitCode}, flaky ${flaky} (${durationMs} ms)`);
  const output = rerun ? `${first.output}\n--- rerun ---\n${rerun.output}` : first.output;
  await files.write(logFile, output);
  return {
    name,
    command,
    exit_code: exitCode,
    duration_ms: durationMs,
    timed_out: last.timedOut,
    flaky,
    log: path.relative(logBase, logFile),
  };
}

function rerunWhenFailed(request: CheckRequest, first: ShellResult): Promise<ShellResult | null> {
  if (first.exitCode === 0) return Promise.resolve(null);
  log(`tenbox check: ${request.name}: failed, running it once more`);
  return shell.run(request.command, { cwd: request.cwd, timeoutMs: request.timeoutMs });
}
