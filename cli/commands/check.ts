import {
  type CheckOutcome,
  type CheckResult,
  type CheckTier,
  type JudgedCheck,
  printedCheck,
} from "../../domain/checks.ts";
import { noChecksError, noHeadError } from "../../domain/errors/checks.ts";
import { manifestError } from "../../domain/errors/manifests.ts";
import { unexpectedAnswerError } from "../../domain/errors/tools.ts";
import { checkFinished, type EventTask, judgedCheckOf } from "../../domain/events.ts";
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
  const outcomes = await collectTier(run);
  return await finishTier(run, outcomes);
}

export async function collectTier(run: TierRun): Promise<CheckOutcome[]> {
  const outcomes: CheckOutcome[] = [];
  for (const [name, command] of Object.entries(run.commands)) {
    const checked = await runCheck(run, { name, command });
    outcomes.push(checked);
  }
  return outcomes;
}

export async function finishTier(run: TierRun, outcomes: CheckOutcome[]): Promise<CheckResult> {
  const task = eventTaskOf(run);
  const finished = { ...task, sha: run.head, tier: run.tier, checks: outcomes };
  const saved = await events.save(checkFinished(finished));
  const judged = await getJudgedCheck(task, saved.id);
  return {
    ...judged,
    task: run.id,
    task_worktree: run.taskWorktree,
    sha: run.head,
    checks: outcomes.map(printedCheck),
    tier: run.tier,
  };
}

function eventTaskOf(run: TierRun): EventTask {
  if (run.projectId === undefined)
    throw manifestError(`tenbox.yaml has no id; run: tenbox start ${run.id}`);
  return { project: run.projectId, task: run.id };
}

async function getJudgedCheck(task: EventTask, id: string): Promise<JudgedCheck> {
  const logged = await events.list(task);
  const judged = judgedCheckOf(logged, id);
  if (judged === null) throw unexpectedAnswerError(`GET /tasks/${task.task}/events`);
  return judged;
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

export async function saveFailedCheckRun(run: TierRun, failed: JudgedCheck): Promise<void> {
  const { head, tier } = run;
  const { ok, summary } = failed;
  await events.save(checkFinished({ ...eventTaskOf(run), sha: head, tier, ok, summary }));
}
