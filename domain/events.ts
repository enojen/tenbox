import path from "node:path";
import { z } from "zod";
import type { ProjectId, TaskId } from "./ids.ts";
import { jsons } from "./utils.ts";

const TENPORT_EVENT = { taskStarted: "task.started", taskClosed: "task.closed" } as const;

const TITLE_MAX_CHARS = 200;

export const RecordedEventsSchema = z.object({ stored: z.number(), skipped: z.number() });

interface TaskStartedBody {
  type: typeof TENPORT_EVENT.taskStarted;
  project: ProjectId;
  task: TaskId;
  title?: string;
}

interface TaskClosedBody {
  type: typeof TENPORT_EVENT.taskClosed;
  project: ProjectId;
  task: TaskId;
}

export type TenportEventBody = TaskStartedBody | TaskClosedBody;

interface Stamp {
  id: string;
  at: string;
}

export type TenportEvent = TenportEventBody & Stamp;

export interface StartedTask {
  project: ProjectId;
  task: TaskId;
  title: string | undefined;
}

export type ClosedTask = Omit<TaskClosedBody, "type">;

export function taskStarted(started: StartedTask): TenportEventBody {
  const { project, task, title } = started;
  const shortTitle = Array.from((title ?? "").trim())
    .slice(0, TITLE_MAX_CHARS)
    .join("");
  return {
    type: TENPORT_EVENT.taskStarted,
    project,
    task,
    ...(shortTitle === "" ? {} : { title: shortTitle }),
  };
}

export function taskClosed(closed: ClosedTask): TenportEventBody {
  const { project, task } = closed;
  return { type: TENPORT_EVENT.taskClosed, project, task };
}

export function readOutboxEvent(text: string): unknown {
  return jsons.parse(text);
}

export function outboxDir(projectDir: string): string {
  return path.join(projectDir, "outbox");
}

const OUTBOX_EVENT_EXTENSION = ".json";

export function outboxEventFile(outbox: string, id: string): string {
  return path.join(outbox, `${id}${OUTBOX_EVENT_EXTENSION}`);
}

export function isOutboxEventFile(name: string): boolean {
  return name.endsWith(OUTBOX_EVENT_EXTENSION);
}
