import { noWorktreeError } from "../../domain/errors/worktrees.ts";
import {
  type EventTask,
  type FoldedTask,
  hasTryScenarios,
  NEXT_STEP,
  type NextStep,
  noteAdded,
  runsOnCluster,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks, type Manifest } from "../../domain/manifests.ts";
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

const TRY_WAITS_NOTE =
  "The task runs on the cluster and the step is try, but Tenport has no project runtime and no try agent yet, so the task waits.";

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

export async function startClusterStep(cluster: ClusterStep, step: NextStep): Promise<NextResult> {
  const { task, manifest } = cluster;
  const session = sessionName(manifest.names, task.task);
  const agent = { session, state: SESSION_START_STATE.skipped };
  const run = await startRunOf(cluster, step);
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
  if (step === NEXT_STEP.try) await noteTryWaits(cluster);
  return null;
}

async function startCheckRun(cluster: ClusterStep): Promise<string | null> {
  const { task, sha, buildImage } = cluster;
  if (sha === null) return null;
  return await runs.startCheckRun({ ...task, sha, buildImage });
}

async function noteTryWaits(cluster: ClusterStep): Promise<void> {
  const body = noteAdded({ ...cluster.task, text: TRY_WAITS_NOTE });
  await events.save(body);
}
