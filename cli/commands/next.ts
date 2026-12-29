import { unknownStepError } from "../../domain/errors/tasks.ts";
import {
  type FoldedTask,
  isNextStep,
  NEXT_STEP,
  type NextStep,
  runsOnCluster,
  startsAgent,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks } from "../../domain/manifests.ts";
import { taskDir } from "../../domain/taskDirs.ts";
import { checkRuns } from "../application/checkRuns.ts";
import { manifests } from "../application/manifests.ts";
import { projects } from "../application/projects.ts";
import { SESSION_START_STATE, type SessionStartInfo, sessions } from "../application/sessions.ts";
import { worktrees } from "../application/worktrees/index.ts";
import type { ClaudeStart } from "../infra/claude/background.ts";
import { env } from "../infra/env.ts";
import { type TaskHead, tenport } from "../infra/tenport.ts";
import { askNextStep, findClusterTask } from "./nextCluster.ts";
import { getWorktreeTask, type WorktreeTask } from "./record.ts";
import type { ClusterNextResult, NextResult } from "./results.ts";
import { claudeStart } from "./start.ts";

export async function nextStepOfTask(id: TaskId): Promise<NextResult | ClusterNextResult> {
  const cluster = await findClusterTask(id);
  if (cluster !== null) return await askNextStep(cluster.task);
  const input = await getStepInput(id);
  if (runsOnCluster(input.folded.state)) return await askNextStep(input.task);
  return await startNextStepOf({ input, step: input.folded.step });
}

export async function startNextStep(id: TaskId): Promise<NextResult> {
  const input = await getStepInput(id);
  return await startNextStepOf({ input, step: input.folded.step });
}

export interface StopContinuation {
  id: TaskId;
  session: string;
}

export async function continueAfterStop(stop: StopContinuation): Promise<NextResult | null> {
  const input = await getStepInput(stop.id);
  const { step } = input.folded;
  if (!startsAgent(step)) return null;
  return await startNextStepOf({ input, step, ignoring: stop.session });
}

interface NextStepOf {
  input: StepInput;
  step: string;
  ignoring?: string;
}

async function startNextStepOf(next: NextStepOf): Promise<NextResult> {
  const { input, step } = next;
  if (!isNextStep(step)) throw unknownStepError(step);
  if (runsOnCluster(input.folded.state)) return startedNothing(input, step);
  const running = await agentRuns(next);
  if (!running) return await startStepOf(input, step);
  const agent = { session: workerStart(input).name, state: SESSION_START_STATE.exists };
  return { ok: true, task: input.task.task, step, agent };
}

export interface StepInput extends WorktreeTask {
  folded: FoldedTask;
}

async function getStepInput(id: TaskId): Promise<StepInput> {
  const worktreeTask = await getWorktreeTask(id);
  const folded = await getFoldedTask(worktreeTask);
  return { ...worktreeTask, folded };
}

async function agentRuns(next: NextStepOf): Promise<boolean> {
  const { input, step } = next;
  if (!startsAgent(step)) return false;
  const targets = [{ dir: input.taskWorktree }];
  return await sessions.anyRunning(
    next.ignoring === undefined ? { targets } : { targets, ignoring: next.ignoring },
  );
}

export async function startStep(input: StepInput): Promise<NextResult> {
  const { step } = input.folded;
  if (!isNextStep(step)) throw unknownStepError(step);
  return await startStepOf(input, step);
}

async function startStepOf(input: StepInput, step: NextStep): Promise<NextResult> {
  if (runsOnCluster(input.folded.state)) return startedNothing(input, step);
  const agent = await startStepWork(input, step);
  return { ok: true, task: input.task.task, step, agent };
}

function startedNothing(input: StepInput, step: NextStep): NextResult {
  const agent = { session: workerStart(input).name, state: SESSION_START_STATE.skipped };
  return { ok: true, task: input.task.task, step, agent };
}

async function startStepWork(input: StepInput, step: NextStep): Promise<SessionStartInfo> {
  if (step !== NEXT_STEP.check) return await startSession(input, step === NEXT_STEP.none);
  const { taskWorktree, task, folded } = input;
  if (folded.sha !== null) await checkRuns.start({ id: task.task, sha: folded.sha, taskWorktree });
  return { session: workerStart(input).name, state: SESSION_START_STATE.skipped };
}

export type WorktreeOfTask = Pick<WorktreeTask, "task" | "taskWorktree">;

export async function getFoldedTask(worktreeOfTask: WorktreeOfTask): Promise<FoldedTask> {
  const taskHead = await getTaskHead(worktreeOfTask);
  return await tenport.getTaskState(taskHead);
}

export async function getTaskHead(worktreeOfTask: WorktreeOfTask): Promise<TaskHead> {
  const { task, taskWorktree } = worktreeOfTask;
  const worktreeHead = await worktrees.getHead(taskWorktree);
  const fullChecks = await worktreeHasFullChecks(taskWorktree);
  return { ...task, ...worktreeHead, fullChecks };
}

async function worktreeHasFullChecks(taskWorktree: string): Promise<boolean> {
  const { project } = await projects.get(taskWorktree);
  const manifest = await manifests.get(project.mainDir, taskWorktree);
  return hasFullChecks(manifest);
}

function workerStart(input: WorktreeTask): ClaudeStart {
  const { task, manifest } = input;
  const dir = taskDir(env().tenboxHome, task.project, task.task);
  return claudeStart({ manifest, taskDir: dir, id: task.task });
}

async function startSession(input: StepInput, skipped: boolean): Promise<SessionStartInfo> {
  const { taskWorktree } = input;
  const start = workerStart(input);
  if (skipped) return { session: start.name, state: SESSION_START_STATE.skipped };
  return await sessions.start({ target: { dir: taskWorktree }, start });
}
