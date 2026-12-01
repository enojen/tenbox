import type { TrackerKind } from "./manifests.ts";

export const TASK_STATUS = {
  queued: "queued",
  inProgress: "in_progress",
  done: "done",
} as const;

export type TaskStatus = (typeof TASK_STATUS)[keyof typeof TASK_STATUS];

export const STATUS_SKIPPED = "skipped";

export interface TrackerTask {
  id: string;
  title: string;
  description: string;
  url: string;
  status: string;
}

export interface TrackerComment {
  author: string;
  date: string;
  body: string;
}

export interface NewTask {
  title: string;
  body: string;
  labels: string[];
}

export interface TaskPlace {
  list?: string;
  parent?: string;
}

export interface TaskRef {
  id: string;
  url: string;
}

export interface Tracker {
  readonly kind: TrackerKind;
  getTask(id: string): Promise<TrackerTask>;
  updateStatus(id: string, status: TaskStatus): Promise<string>;
  comments(id: string): Promise<TrackerComment[]>;
  findOpen(title: string): Promise<TaskRef | null>;
  create(task: NewTask): Promise<TaskRef>;
}

export function labelsIntoBody(task: NewTask): NewTask {
  if (task.labels.length === 0) return task;
  const line = `Suggested labels: ${task.labels.join(", ")}`;
  return { title: task.title, body: `${line}\n\n${task.body}`, labels: [] };
}

export const oldestFirst = (comments: TrackerComment[]): TrackerComment[] =>
  [...comments].sort((a, b) => a.date.localeCompare(b.date));
