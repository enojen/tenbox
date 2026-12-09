import { manifestError } from "../../domain/errors/manifests.ts";
import type { ProjectId, TaskId } from "../../domain/ids.ts";
import { lanes } from "../application/lanes.ts";
import { organizations } from "../application/organizations.ts";
import { projects } from "../application/projects.ts";
import { env } from "../infra/env.ts";
import { tenport } from "../infra/tenport.ts";
import type { LaneInput } from "./lane.ts";
import type { TaskAddResult, TaskNewResult, TaskResult } from "./results.ts";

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

export interface TaskNewInput extends LaneInput {
  phase: number;
  project: string;
  title: string;
  description: string;
}

export async function newTask(input: TaskNewInput): Promise<TaskNewResult> {
  const { lane, phase, project, title, description } = input;
  const organization = await organizations.get(input.organization);
  const plan = { organization, lane, phase, projectName: project, title, description };
  const added = await lanes.newTask(plan);
  return { ok: true, task: added.task, project: added.project, lane, phase, url: added.url };
}

export interface TaskAddInput extends LaneInput {
  phase: number;
  project: string;
  task: TaskId;
}

export async function addTask(input: TaskAddInput): Promise<TaskAddResult> {
  const { lane, phase, project, task } = input;
  const organization = await organizations.get(input.organization);
  const added = await lanes.addTask({ organization, lane, phase, projectName: project, task });
  return { ok: true, task: added.task, project: added.project, lane, phase };
}
