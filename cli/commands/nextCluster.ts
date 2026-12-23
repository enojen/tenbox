import { noWorktreeError } from "../../domain/errors/worktrees.ts";
import { type EventTask, type FoldedTask, runsOnCluster } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks, type Manifest } from "../../domain/manifests.ts";
import { projects } from "../application/projects.ts";
import { worktrees } from "../application/worktrees/index.ts";
import { env } from "../infra/env.ts";
import { tenport } from "../infra/tenport.ts";
import type { ClusterNextResult } from "./results.ts";

export interface ClusterTask {
  task: EventTask;
  manifest: Manifest;
  folded: FoldedTask;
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

interface ClusterOfTask {
  task: EventTask;
  manifest: Manifest;
}

async function getClusterState(cluster: ClusterOfTask): Promise<FoldedTask> {
  const { task, manifest } = cluster;
  return await tenport.getTaskState({ ...task, fullChecks: hasFullChecks(manifest) });
}

export async function askNextStep(task: EventTask): Promise<ClusterNextResult> {
  const { step, run } = await tenport.startNextStep(task);
  return { ok: true, task: task.task, step, run };
}
