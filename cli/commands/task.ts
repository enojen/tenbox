import { manifestError } from "../../domain/errors/manifests.ts";
import type { ProjectId, TaskId } from "../../domain/ids.ts";
import { projects } from "../application/projects.ts";
import { env } from "../infra/env.ts";
import { tenport } from "../infra/tenport.ts";
import type { TaskResult } from "./results.ts";

export async function showTask(id: TaskId): Promise<TaskResult> {
  const project = await getProjectId();
  const { title, description, url, comments } = await tenport.getTask({ project, task: id });
  return { ok: true, task: id, title, description: description ?? null, url, comments };
}

async function getProjectId(): Promise<ProjectId> {
  const { manifest } = await projects.get(env().cwd);
  if (manifest.id === undefined) throw manifestError("tenbox.yaml has no id; run: tenbox start");
  return manifest.id;
}
