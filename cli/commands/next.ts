import { isRuntimeError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import {
  type FoldedTask,
  hasTryScenarios,
  NEXT_STEP,
  type NextStep,
  runsOnCluster,
  runtimeFailed,
  startsAgent,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks } from "../../domain/manifests.ts";
import { PLUGIN_AGENT, tryPrompt, trySessionName } from "../../domain/sessions.ts";
import { taskDir, tryDir } from "../../domain/taskDirs.ts";
import { checkRuns } from "../application/checkRuns.ts";
import { events } from "../application/events.ts";
import { manifests } from "../application/manifests.ts";
import { projects } from "../application/projects.ts";
import { SESSION_START_STATE, type SessionStartInfo, sessions } from "../application/sessions.ts";
import { type TryTarget, tries } from "../application/tries.ts";
import type { ClaudeStart } from "../infra/claude/background.ts";
import { env } from "../infra/env.ts";
import { log } from "../infra/log.ts";
import { type TaskHead, tenport } from "../infra/tenport.ts";
import { getWorktreeHead } from "./done.ts";
import {
  type ClusterStep,
  clusterStepOf,
  clusterStepOfTask,
  findClusterTask,
  startClusterStep,
} from "./nextCluster.ts";
import { getWorktreeTask, type WorktreeTask } from "./record.ts";
import type { NextResult } from "./results.ts";
import { claudeStart } from "./start.ts";

export async function startNextStep(id: TaskId): Promise<NextResult> {
  const cluster = await findClusterTask(id);
  if (cluster !== null)
    return await startClusterStep(clusterStepOfTask(cluster), clusterStepOf(cluster));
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
  step: NextStep;
  ignoring?: string;
}

async function startNextStepOf(next: NextStepOf): Promise<NextResult> {
  const { input, step } = next;
  if (runsOnCluster(input.folded.state)) return await startStepOf(input, step);
  const running = await agentRuns(next);
  if (!running) return await startStepOf(input, step);
  const agent = { session: workerStart(input).name, state: SESSION_START_STATE.exists };
  return { ok: true, task: input.task.task, step, agent };
}

export async function startStepOfTask(id: TaskId): Promise<NextResult> {
  const input = await getStepInput(id);
  return await startStep(input);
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
  const { task, taskWorktree } = input;
  const tryWorktree = tryDir(env().tenboxHome, task.project, task.task);
  const targets = [{ dir: taskWorktree }, { dir: tryWorktree }];
  return await sessions.anyRunning(
    next.ignoring === undefined ? { targets } : { targets, ignoring: next.ignoring },
  );
}

export async function startStep(input: StepInput): Promise<NextResult> {
  return await startStepOf(input, input.folded.step);
}

async function startStepOf(input: StepInput, step: NextStep): Promise<NextResult> {
  if (runsOnCluster(input.folded.state))
    return await startClusterStep(clusterStepOfInput(input), step);
  if (step === NEXT_STEP.try) return await startTryOrFail(input);
  const agent = await startStepWork(input, step);
  return { ok: true, task: input.task.task, step, agent };
}

async function startStepWork(input: StepInput, step: NextStep): Promise<SessionStartInfo> {
  if (step !== NEXT_STEP.check) return await startSession(input, step === NEXT_STEP.none);
  const { taskWorktree, task, folded } = input;
  if (folded.sha !== null) await checkRuns.start({ id: task.task, sha: folded.sha, taskWorktree });
  return { session: workerStart(input).name, state: SESSION_START_STATE.skipped };
}

async function startTryOrFail(input: StepInput): Promise<NextResult> {
  try {
    const agent = await startTry(input);
    return { ok: true, task: input.task.task, step: NEXT_STEP.try, agent };
  } catch (e) {
    if (!isRuntimeError(e)) throw e;
    return await failRuntime({ input, reason: errorMessage(e) });
  }
}

interface RuntimeFailure {
  input: StepInput;
  reason: string;
}

async function failRuntime(failure: RuntimeFailure): Promise<NextResult> {
  const { input, reason } = failure;
  const { task, taskWorktree, folded } = input;
  const sha = folded.sha ?? "";
  await events.save(runtimeFailed({ ...task, sha, reason }));
  await stopRuntimeOnce({ id: task.task, sha, taskWorktree });
  const foldedAfterFailure = await getFoldedTask(input);
  return await startStep({ ...input, folded: foldedAfterFailure });
}

async function stopRuntimeOnce(target: TryTarget): Promise<void> {
  try {
    await tries.stopRuntime(target);
  } catch (e) {
    if (!isRuntimeError(e)) throw e;
    log(`tenbox: docker compose down failed: ${errorMessage(e)}`);
  }
}

async function startTry(input: StepInput): Promise<SessionStartInfo> {
  const { task, folded, taskWorktree, manifest } = input;
  const sha = folded.sha ?? "";
  const address = await tries.startRuntime({ id: task.task, sha, taskWorktree });
  await tries.removeDir(task);
  const tryDir = await tries.ensureDir(task);
  const start: ClaudeStart = {
    ...workerStart(input),
    addDir: tryDir,
    agent: PLUGIN_AGENT.try,
    name: trySessionName(manifest.names, task.task),
    prompt: tryPrompt({ task: task.task, address }),
  };
  return await sessions.start({ target: { dir: tryDir }, start });
}

export type WorktreeOfTask = Pick<WorktreeTask, "task" | "taskWorktree">;

export async function getFoldedTask(worktreeOfTask: WorktreeOfTask): Promise<FoldedTask> {
  const taskHead = await getTaskHead(worktreeOfTask);
  return await tenport.getTaskState(taskHead);
}

export async function getTaskHead(worktreeOfTask: WorktreeOfTask): Promise<TaskHead> {
  const { task, taskWorktree } = worktreeOfTask;
  const worktreeHead = await getWorktreeHead(taskWorktree);
  const fullChecks = await worktreeHasFullChecks(taskWorktree);
  return { ...task, ...worktreeHead, fullChecks };
}

async function worktreeHasFullChecks(taskWorktree: string): Promise<boolean> {
  const { project } = await projects.get(taskWorktree);
  const manifest = await manifests.get(project.mainDir, taskWorktree);
  return hasFullChecks(manifest);
}

function clusterStepOfInput(input: StepInput): ClusterStep {
  const { task, manifest, folded } = input;
  const { state, sha } = folded;
  const base = state.base ?? null;
  return { task, manifest, base, sha, buildImage: hasTryScenarios(state) };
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
