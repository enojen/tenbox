import {
  type CheckOutcome,
  type CheckResult,
  type CheckTier,
  hasFailed,
  summarizeChecks,
} from "../../domain/checks.ts";
import { noChecksError, noHeadError } from "../../domain/errors/checks.ts";
import { checkFinished } from "../../domain/events.ts";
import type { ProjectId, TaskId } from "../../domain/ids.ts";
import { checkLogFile, checkLogsDir, taskDirLink } from "../../domain/taskDirs.ts";
import { checks } from "../application/checks.ts";
import { events } from "../application/events.ts";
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

export interface TierRun {
  id: TaskId;
  projectId: ProjectId | undefined;
  dir: string;
  tier: CheckTier;
  taskWorktree: string;
  cwd: string;
  commands: Record<string, string>;
  head: string;
  timeoutMs: number;
}

interface NamedCheck {
  name: string;
  command: string;
}

export async function runChecks(input: CheckInput): Promise<CheckResult> {
  const run = await prepareRun(input);
  return await runTier(run);
}

async function runTier(run: TierRun): Promise<CheckResult> {
  const result = await collectTier(run);
  await saveCheckFinished(run, result);
  return result;
}

export async function collectTier(run: TierRun): Promise<CheckResult> {
  const results: CheckOutcome[] = [];
  for (const [name, command] of Object.entries(run.commands)) {
    const checked = await runCheck(run, { name, command });
    results.push(checked);
  }
  return buildResult(run, results);
}

export async function prepareRun(input: CheckInput): Promise<TierRun> {
  const taskWorktree = await worktrees.get(input.id);
  const { project, manifest } = await projects.get(taskWorktree);
  const tierChecks = await getChecks(project.mainDir, taskWorktree, input.tier);
  const dir = taskDirLink(taskWorktree);
  await files.mkdir(checkLogsDir(dir));
  const head = await getHead(taskWorktree);
  return {
    id: input.id,
    projectId: manifest.id,
    dir,
    tier: input.tier,
    taskWorktree,
    cwd: taskWorktree,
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
  const { cwd, taskWorktree, timeoutMs } = run;
  return checks.run({ ...check, cwd, logBase: taskWorktree, timeoutMs, logFile });
}

function buildResult(run: TierRun, results: CheckOutcome[]): CheckResult {
  return {
    ok: !results.some(hasFailed),
    task: run.id,
    task_worktree: run.taskWorktree,
    sha: run.head,
    checks: results,
    summary: summarizeChecks(results),
    tier: run.tier,
  };
}

export interface FinishedResult {
  ok: boolean;
  summary: string;
  output?: string;
}

export async function saveCheckFinished(run: TierRun, result: FinishedResult): Promise<void> {
  const { id, projectId, dir, head, tier } = run;
  if (projectId === undefined) return;
  const { ok, summary, output } = result;
  const finished = { project: projectId, task: id, sha: head, tier, ok, summary };
  const body = checkFinished(output === undefined ? finished : { ...finished, output });
  await events.save({ taskDir: dir, body });
}
