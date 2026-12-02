import path from "node:path";
import {
  type CheckOutcome,
  type CheckResult,
  type CheckTier,
  hasFailed,
  summarizeChecks,
} from "../../domain/checks.ts";
import { noHeadError } from "../../domain/errors/git.ts";
import { noChecksError } from "../../domain/errors/manifest.ts";
import type { TaskId } from "../../domain/ids.ts";
import {
  checkLogFile,
  checkLogsDir,
  checksFile,
  checksFullFile,
  taskDirLink,
} from "../../domain/taskDirs.ts";
import { checks } from "../application/checks.ts";
import { manifests } from "../application/manifests.ts";
import { projects } from "../application/projects.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { files } from "../infra/files.ts";
import { git } from "../infra/git.ts";

export interface CheckInput {
  id: TaskId;
  tier: CheckTier;
  timeoutMs: number;
}

interface TierRun {
  dir: string;
  tier: CheckTier;
  taskWorktree: string;
  commands: Record<string, string>;
  head: string;
  timeoutMs: number;
}

interface NamedCheck {
  name: string;
  cmd: string;
}

const RESULT_FILES: Record<CheckTier, (dir: string) => string> = {
  fast: checksFile,
  full: checksFullFile,
};

export async function runChecks(input: CheckInput): Promise<CheckResult> {
  const run = await prepareRun(input);
  const results: CheckOutcome[] = [];
  for (const [name, cmd] of Object.entries(run.commands)) {
    const checked = await runCheck(run, { name, cmd });
    results.push(checked);
  }
  const result = buildResult(input, run, results);
  await files.writeJson(RESULT_FILES[run.tier](run.dir), result);
  return result;
}

async function prepareRun(input: CheckInput): Promise<TierRun> {
  const taskWorktree = await worktrees.get(input.id);
  const { project } = await projects.get(taskWorktree);
  const tierChecks = await getChecks(project.mainDir, taskWorktree, input.tier);
  const dir = taskDirLink(taskWorktree);
  await files.mkdir(checkLogsDir(dir));
  const head = await getHead(taskWorktree);
  return {
    dir,
    tier: input.tier,
    taskWorktree,
    commands: tierChecks,
    head,
    timeoutMs: input.timeoutMs,
  };
}

async function getChecks(
  mainDir: string,
  taskWorktree: string,
  tier: CheckTier,
): Promise<Record<string, string>> {
  const manifest = await manifests.get(mainDir, taskWorktree);
  const { fast, full } = manifest.checks;
  if (Object.keys(fast).length + Object.keys(full).length === 0) {
    throw noChecksError();
  }
  return manifest.checks[tier];
}

async function getHead(taskWorktree: string): Promise<string> {
  const head = await git.findCommit(taskWorktree, "HEAD");
  if (head === null) throw noHeadError(taskWorktree);
  return head;
}

function runCheck(run: TierRun, check: NamedCheck): Promise<CheckOutcome> {
  const logFile = checkLogFile(run.dir, check.name);
  return checks.run({ ...check, cwd: run.taskWorktree, timeoutMs: run.timeoutMs, logFile });
}

function buildResult(input: CheckInput, run: TierRun, results: CheckOutcome[]): CheckResult {
  return {
    ok: !results.some(hasFailed),
    task: input.id,
    worktree: run.taskWorktree,
    commit: run.head,
    checks: results,
    summary: summarizeChecks(results),
    file: path.relative(run.taskWorktree, RESULT_FILES[run.tier](run.dir)),
    tier: run.tier,
  };
}
