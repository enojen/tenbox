import { isRuntimeError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";
import { unknownStepError } from "../../domain/errors/tasks.ts";
import { noWorktreeError } from "../../domain/errors/worktrees.ts";
import {
  type EventTask,
  type FoldedTask,
  hasTryScenarios,
  isNextStep,
  NEXT_STEP,
  type NextStep,
  runsOnCluster,
  runtimeFailed,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks, type Manifest } from "../../domain/manifests.ts";
import { RUNTIME_READY_TIMEOUT_MS } from "../../domain/runs.ts";
import { sessionName } from "../../domain/sessions.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { runs } from "../application/runs.ts";
import { SESSION_START_STATE } from "../application/sessions.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { env } from "../infra/env.ts";
import { tenport } from "../infra/tenport.ts";
import type { NextResult } from "./results.ts";

export interface ClusterTask {
  task: EventTask;
  manifest: Manifest;
  folded: FoldedTask;
}

export interface ClusterStep {
  task: EventTask;
  manifest: Manifest;
  base: string | null;
  sha: string | null;
  buildImage: boolean;
}

export async function findClusterTask(id: TaskId): Promise<ClusterTask | null> {
  const found = await worktrees.find(id);
  if (found !== null) return null;
  const { manifest } = await projects.get(env().cwd);
  if (manifest.id === undefined) throw noWorktreeError(id);
  const task = { project: manifest.id, task: id };
  const folded = await getClusterState({ task, manifest });
  if (!runsOnCluster(folded.state)) throw noWorktreeError(id);
  return { task, manifest, folded };
}

export type ClusterOfTask = Omit<ClusterTask, "folded">;

export async function getClusterState(cluster: ClusterOfTask): Promise<FoldedTask> {
  const { task, manifest } = cluster;
  return await tenport.getTaskState({ ...task, fullChecks: hasFullChecks(manifest) });
}

export function clusterStepOf(cluster: ClusterTask): ClusterStep {
  const { task, manifest, folded } = cluster;
  const { state, sha } = folded;
  const base = state.base ?? null;
  return { task, manifest, base, sha, buildImage: hasTryScenarios(state) };
}

export async function startClusterStep(cluster: ClusterStep, step: string): Promise<NextResult> {
  if (!isNextStep(step)) throw unknownStepError(step);
  if (step === NEXT_STEP.try) return await startTryOrFail(cluster);
  const run = await startRunOf(cluster, step);
  return resultOf({ cluster, step, run });
}

interface StepRun {
  cluster: ClusterStep;
  step: NextStep;
  run: string | null;
}

function resultOf(stepRun: StepRun): NextResult {
  const { cluster, step, run } = stepRun;
  const { task, manifest } = cluster;
  const session = sessionName(manifest.names, task.task);
  const agent = { session, state: SESSION_START_STATE.skipped };
  const result: NextResult = { ok: true, task: task.task, step, agent };
  return run === null ? result : { ...result, run };
}

async function startRunOf(cluster: ClusterStep, step: NextStep): Promise<string | null> {
  const { task } = cluster;
  if (step === NEXT_STEP.worker || step === NEXT_STEP.pullRequestWorker)
    return await runs.startWorkerAgent({
      ...task,
      base: cluster.base ?? cluster.manifest.base,
    });
  if (step === NEXT_STEP.check) return await startCheckRun(cluster);
  return null;
}

async function startCheckRun(cluster: ClusterStep): Promise<string | null> {
  const { task, sha, buildImage } = cluster;
  if (sha === null) return null;
  return await runs.startCheckRun({ ...task, sha, buildImage });
}

async function startTryOrFail(cluster: ClusterStep): Promise<NextResult> {
  const { task, sha } = cluster;
  if (sha === null) return resultOf({ cluster, step: NEXT_STEP.try, run: null });
  const runtime = await runs.startProjectRuntime({ ...task, sha });
  try {
    await runs.waitUntilReady({ name: runtime, timeoutMs: RUNTIME_READY_TIMEOUT_MS });
    const run = await runs.startTryAgent({ ...task, sha, runtime });
    return resultOf({ cluster, step: NEXT_STEP.try, run });
  } catch (e) {
    if (!isRuntimeError(e)) throw e;
    return await failRuntime({ cluster, sha, runtime, reason: errorMessage(e) });
  }
}

interface RuntimeFailure {
  cluster: ClusterStep;
  sha: string;
  runtime: string;
  reason: string;
}

async function failRuntime(failure: RuntimeFailure): Promise<NextResult> {
  const { cluster, sha, runtime, reason } = failure;
  const { task, manifest } = cluster;
  await events.save(runtimeFailed({ ...task, sha, reason }));
  await runs.remove(runtime);
  const folded = await getClusterState({ task, manifest });
  return await startClusterStep(clusterStepOf({ task, manifest, folded }), folded.step);
}
