import { TenboxError } from "../../domain/errors/index.ts";
import { noWorktreeError } from "../../domain/errors/worktrees.ts";
import {
  type EventTask,
  type FoldedState,
  foldEvents,
  isClusterTask,
  NEXT_STEP,
  type NextStep,
  nextStep,
  noteAdded,
  tryScenarios,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks, type Manifest } from "../../domain/manifests.ts";
import { sessionName } from "../../domain/sessions.ts";
import { taskDir, taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { runs } from "../application/runs.ts";
import { SESSION_START_STATE } from "../application/sessions.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { env } from "../infra/env.ts";
import type { NextResult } from "./results.ts";

export interface ClusterTask {
  task: EventTask;
  manifest: Manifest;
  taskDir: string;
  state: FoldedState;
}

const TRY_WAITS_NOTE =
  "The task runs on the cluster and the step is try, but Tenport has no project runtime and no try agent yet, so the task waits.";

interface ClusterTaskSource {
  task: EventTask;
  manifest: Manifest;
  taskWorktree: string;
  state: FoldedState;
}

export function clusterTaskOf(source: ClusterTaskSource): ClusterTask {
  const { task, manifest, taskWorktree, state } = source;
  return { task, manifest, taskDir: taskDirLink(taskWorktree), state };
}

export async function findClusterTask(id: TaskId): Promise<ClusterTask | null> {
  const found = await hasWorktree(id);
  if (found) return null;
  const { manifest } = await projects.get(env().cwd);
  if (manifest.id === undefined) throw noWorktreeError(id);
  const task = { project: manifest.id, task: id };
  const dir = taskDir(env().tenboxHome, manifest.id, id);
  const logged = await events.list({ taskDir: dir, task });
  const state = foldEvents(logged);
  if (!isClusterTask(state)) throw noWorktreeError(id);
  return { task, manifest, taskDir: dir, state };
}

async function hasWorktree(id: TaskId): Promise<boolean> {
  try {
    await worktrees.get(id);
    return true;
  } catch (e) {
    if (e instanceof TenboxError && e.code === noWorktreeError(id).code) return false;
    throw e;
  }
}

export function clusterStepOf(cluster: ClusterTask): NextStep {
  return nextStep({ state: cluster.state, hasFullChecks: hasFullChecks(cluster.manifest) });
}

export async function startClusterStep(cluster: ClusterTask, step: NextStep): Promise<NextResult> {
  const { task, manifest } = cluster;
  const session = sessionName(manifest.names, task.task);
  const claude = { session, state: SESSION_START_STATE.skipped };
  const run = await startRunOf(cluster, step);
  const result: NextResult = { ok: true, task: task.task, step, claude };
  return run === null ? result : { ...result, run };
}

async function startRunOf(cluster: ClusterTask, step: NextStep): Promise<string | null> {
  const { task } = cluster;
  if (step === NEXT_STEP.worker || step === NEXT_STEP.pullRequestWorker)
    return await runs.startWorkerAgent({
      ...task,
      base: cluster.state.base ?? cluster.manifest.base,
    });
  if (step === NEXT_STEP.check) return await startCheckRun(cluster);
  if (step === NEXT_STEP.try) await noteTryWaits(cluster);
  return null;
}

async function startCheckRun(cluster: ClusterTask): Promise<string | null> {
  const { task, state } = cluster;
  const sha = state.gates.at(-1);
  if (sha === undefined) return null;
  const buildImage = tryScenarios(state).length > 0;
  return await runs.startCheckRun({ ...task, sha, buildImage });
}

async function noteTryWaits(cluster: ClusterTask): Promise<void> {
  const body = noteAdded({ ...cluster.task, text: TRY_WAITS_NOTE });
  await events.save({ taskDir: cluster.taskDir, body });
}
