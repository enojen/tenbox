import path from "node:path";
import { type CheckOutcome, type CheckResult, readCheckResult } from "../../domain/checks.ts";
import {
  compareWithBaseline,
  type FailureLine,
  judgeRerun,
  parseFailures,
} from "../../domain/failures.ts";
import type { Project } from "../../domain/projects.ts";
import { elapsedMs } from "../infra/clock.ts";
import { log } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { type ShellResult, shell } from "../infra/shell.ts";
import { type BaselineHit, baselines } from "./baselines.ts";

/**
 * One check run and judged: only failures the base commit did not have count. `find` reads what
 * `tenbox check` wrote.
 */
export const checks = { run, find };

interface CheckRequest {
  project: Project;
  /** Where the command runs. */
  cwd: string;
  name: string;
  cmd: string;
  pattern: string;
  /** The manifest's `setup`, for a baseline taken at the base commit. */
  setup: string | undefined;
  baseSha: string;
  timeoutMs: number;
  /** Where the raw output of the command goes. */
  logFile: string;
}

async function run(request: CheckRequest): Promise<CheckOutcome> {
  const { name, cmd, cwd, pattern, baseSha, timeoutMs, logFile } = request;
  log(`tenbox check: ${name}: ${cmd}`);
  const started = performance.now();
  const first = await shell.run(cmd, { cwd, timeoutMs });
  const firstFailures = parseFailures(first.output, shell.exitCode(first), pattern);
  const hit = await findBaseline(request, firstFailures);
  const firstJudged = compareWithBaseline(hit?.lines ?? [], firstFailures);
  const second = await rerunWhenNew({ request, newCount: firstJudged.newFailures.length });
  const last = second ?? first;
  const exitCode = shell.exitCode(last);
  const durationMs = elapsedMs(started);
  const current = second ? parseFailures(second.output, exitCode, pattern) : firstFailures;
  const judged = compareWithBaseline(hit?.lines ?? [], current);
  const fixed = judged.fixed;
  const { newFailures, flaky } = judgeRerun(firstJudged.newFailures, judged.newFailures);
  log(
    `tenbox check: ${name}: ${current.length} failures, ${newFailures.length} new, ${flaky.length} flaky, ${fixed.length} fixed (${durationMs} ms)`,
  );
  const output = second ? `${first.output}\n--- rerun ---\n${second.output}` : first.output;
  await files.write(logFile, output);
  return {
    name,
    cmd,
    exit_code: exitCode,
    duration_ms: durationMs,
    timed_out: last.timedOut,
    failures: current.length,
    new_failures: newFailures,
    flaky,
    fixed,
    baseline: {
      sha: hit?.sha ?? baseSha,
      source: hit?.source ?? "none",
      failures: hit?.lines.length ?? 0,
    },
    log: path.relative(cwd, logFile),
  };
}

/**
 * An older baseline lacks the failures main gained since; new failures against one take the base
 * commit's own before they count.
 */
async function findBaseline(
  request: CheckRequest,
  failures: FailureLine[],
): Promise<BaselineHit | null> {
  const baseline = { ...request, taskWorktree: request.cwd, check: request.name };
  const hit = await baselines.find(baseline);
  if (hit?.sha === request.baseSha) return hit;
  const { newFailures } = compareWithBaseline(hit?.lines ?? [], failures);
  if (newFailures.length === 0) return hit;
  return baselines.takeAtBase(baseline);
}

interface RerunRequest {
  request: CheckRequest;
  newCount: number;
}

/** One more run when the first had new failures; a green check costs nothing extra. */
function rerunWhenNew(rerun: RerunRequest): Promise<ShellResult | null> {
  const { request, newCount } = rerun;
  if (newCount === 0) return Promise.resolve(null);
  log(`tenbox check: ${request.name}: ${newCount} new, running it once more`);
  return shell.run(request.cmd, { cwd: request.cwd, timeoutMs: request.timeoutMs });
}

/** The check result in `file`; null when it is missing, `bad-file` when it is not valid. */
async function find(file: string): Promise<CheckResult | null> {
  const text = await files.read(file);
  return text === null ? null : readCheckResult(text, file);
}
