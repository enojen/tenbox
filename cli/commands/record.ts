import { manifestError } from "../../domain/errors/manifests.ts";
import {
  decisionMade,
  type EventTask,
  intentWritten,
  noteAdded,
  type TenportEventBody,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import type { Manifest } from "../../domain/manifests.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { projects } from "../application/projects.ts";
import { worktrees } from "../application/worktrees/index.ts";
import type { RecordResult } from "./results.ts";

export interface IntentInput {
  id: TaskId;
  goal: string;
  behaviours: string[];
  newFiles: string[];
}

export interface TextInput {
  id: TaskId;
  text: string;
}

type BodyOf = (task: EventTask) => TenportEventBody;

export function recordIntent(input: IntentInput): Promise<RecordResult> {
  const { id, goal, behaviours, newFiles } = input;
  return saveRecord(id, (task) =>
    intentWritten({ ...task, goal, behaviours, new_files: newFiles }),
  );
}

export function recordDecision(input: TextInput): Promise<RecordResult> {
  return saveRecord(input.id, (task) => decisionMade({ ...task, text: input.text }));
}

export function recordNote(input: TextInput): Promise<RecordResult> {
  return saveRecord(input.id, (task) => noteAdded({ ...task, text: input.text }));
}

export interface WorktreeTask {
  taskWorktree: string;
  task: EventTask;
  manifest: Manifest;
}

export async function getWorktreeTask(id: TaskId): Promise<WorktreeTask> {
  const taskWorktree = await worktrees.get(id);
  const { manifest } = await projects.get(taskWorktree);
  if (manifest.id === undefined)
    throw manifestError(`tenbox.yaml has no id; run: tenbox start ${id}`);
  return { taskWorktree, task: { project: manifest.id, task: id }, manifest };
}

export async function saveRecord(id: TaskId, bodyOf: BodyOf): Promise<RecordResult> {
  const { taskWorktree, task } = await getWorktreeTask(id);
  const event = await events.save({ taskDir: taskDirLink(taskWorktree), body: bodyOf(task) });
  return { ok: true, task: id, event };
}
