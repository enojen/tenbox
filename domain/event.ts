import path from "node:path";
import { z } from "zod";
import type { ProjectId, TaskId } from "./ids.ts";
import { jsons } from "./utils.ts";

const TENPORT_EVENT = { taskStarted: "task.started", taskClosed: "task.closed" } as const;

const TITLE_MAX_CHARS = 200;

const text = z.string().min(1);

const StampSchema = z.object({ id: text, at: z.iso.datetime() });

const TaskStartedBodySchema = z.object({
  type: z.literal(TENPORT_EVENT.taskStarted),
  project: text,
  task: text,
  title: text.optional(),
});

const TaskClosedBodySchema = z.object({
  type: z.literal(TENPORT_EVENT.taskClosed),
  project: text,
  task: text,
});

export type TenportEventBody =
  | z.infer<typeof TaskStartedBodySchema>
  | z.infer<typeof TaskClosedBodySchema>;

export type TenportEvent = TenportEventBody & z.infer<typeof StampSchema>;

export interface StartedTask {
  project: ProjectId;
  task: TaskId;
  title: string | undefined;
}

export interface ClosedTask {
  project: ProjectId;
  task: TaskId;
}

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

export function outboxEvent(text: string): unknown {
  return jsons.parse(text);
}

export function outboxDir(projectDir: string): string {
  return path.join(projectDir, "outbox");
}

export function outboxEventFile(outbox: string, id: string): string {
  return path.join(outbox, `${id}.json`);
}
