import { z } from "zod";
import type { TaskId } from "./ids.ts";
import type { NewTask, Task } from "./tasks.ts";

export const TRACKER_KIND = {
  none: "none",
  clickup: "clickup",
  github: "github",
} as const;

export const TrackerKindSchema = z.enum(TRACKER_KIND);

export type TrackerKind = z.infer<typeof TrackerKindSchema>;

export interface Tracker {
  readonly kind: TrackerKind;
  getTask(id: TaskId): Promise<Task>;
  updateTaskStatus(id: TaskId, name: string): Promise<string>;
  createTask(task: NewTask): Promise<Task>;
}
