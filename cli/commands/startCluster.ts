import { startedOnClusterError } from "../../domain/errors/tasks.ts";
import {
  assertNotWaiting,
  RUNS_ON,
  type TenportEventBody,
  taskStarted,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { hasFullChecks } from "../../domain/manifests.ts";
import { taskBranch } from "../../domain/worktrees.ts";
import { events } from "../application/events.ts";
import { manifests } from "../application/manifests.ts";
import { projects } from "../application/projects.ts";
import { runs } from "../application/runs.ts";
import { env } from "../infra/env.ts";
import { tenport } from "../infra/tenport.ts";
import type { ClusterStartResult } from "./results.ts";

export interface ClusterStartInput {
  id: TaskId;
  base: string | undefined;
  force: boolean;
}

export async function startClusterTask(input: ClusterStartInput): Promise<ClusterStartResult> {
  const { id } = input;
  const { project, manifest } = await projects.get(env().cwd);
  const projectId = await manifests.ensureId(project.mainDir);
  if (!input.force) {
    const fullChecks = hasFullChecks(manifest);
    const folded = await tenport.getTaskState({ project: projectId, task: id, fullChecks });
    assertNotWaiting(id, folded);
  }
  const base = input.base ?? manifest.base;
  await manifests.assertCommitted(project.mainDir, base);
  const branch = taskBranch(manifest.names, id);
  const { title, url } = await tenport.getTask({ project: projectId, task: id });
  const body = taskStarted({
    project: projectId,
    task: id,
    branch,
    base,
    runs_on: RUNS_ON.cluster,
    title,
    url,
  });
  await saveStarted(id, body);
  const run = await runs.startWorkerAgent({ project: projectId, task: id, base });
  return { ok: true, task: id, project: project.name, branch, base, run };
}

async function saveStarted(id: TaskId, body: TenportEventBody): Promise<void> {
  try {
    await events.save(body);
  } catch (e) {
    throw tenport.isTaskInProgress(e) ? startedOnClusterError(id) : e;
  }
}
