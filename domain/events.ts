import path from "node:path";
import { z } from "zod";
import { CHECK_TIER, type CheckTier } from "./checks.ts";
import { isProjectId, isSafeName, type ProjectId, projectId, type TaskId, taskId } from "./ids.ts";
import { jsons } from "./utils.ts";

const TENPORT_EVENT = {
  taskStarted: "task.started",
  taskClosed: "task.closed",
  checkFinished: "check.finished",
} as const;

const TENPORT_EVENT_TYPES: string[] = Object.values(TENPORT_EVENT);

export const RecordedEventsSchema = z.object({ stored: z.number(), skipped: z.number() });

interface TaskStartedBody {
  type: typeof TENPORT_EVENT.taskStarted;
  project: ProjectId;
  task: TaskId;
  branch: string;
  base: string;
}

interface TaskClosedBody {
  type: typeof TENPORT_EVENT.taskClosed;
  project: ProjectId;
  task: TaskId;
}

interface CheckFinishedBody {
  type: typeof TENPORT_EVENT.checkFinished;
  project: ProjectId;
  task: TaskId;
  sha: string;
  tier: CheckTier;
  ok: boolean;
  summary: string;
}

export type TenportEventBody = TaskStartedBody | TaskClosedBody | CheckFinishedBody;

interface Stamp {
  id: string;
  at: string;
}

export type TenportEvent = TenportEventBody & Stamp;

export type StartedTask = Omit<TaskStartedBody, "type">;

export type ClosedTask = Omit<TaskClosedBody, "type">;

export type FinishedCheck = Omit<CheckFinishedBody, "type">;

export function taskStarted(started: StartedTask): TenportEventBody {
  const { project, task, branch, base } = started;
  return { type: TENPORT_EVENT.taskStarted, project, task, branch, base };
}

export function taskClosed(closed: ClosedTask): TenportEventBody {
  const { project, task } = closed;
  return { type: TENPORT_EVENT.taskClosed, project, task };
}

export function checkFinished(finished: FinishedCheck): TenportEventBody {
  const { project, task, sha, tier, ok, summary } = finished;
  return { type: TENPORT_EVENT.checkFinished, project, task, sha, tier, ok, summary };
}

const StampFields = { id: z.string(), at: z.iso.datetime() };

const TaskEventFields = {
  ...StampFields,
  project: z.string().refine(isProjectId).transform(projectId),
  task: z.string().refine(isSafeName).transform(taskId),
};

const TenportEventSchema: z.ZodType<TenportEvent> = z.discriminatedUnion("type", [
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.taskStarted),
    branch: z.string(),
    base: z.string(),
  }),
  z.object({ ...TaskEventFields, type: z.literal(TENPORT_EVENT.taskClosed) }),
  z.object({
    ...TaskEventFields,
    type: z.literal(TENPORT_EVENT.checkFinished),
    sha: z.string(),
    tier: z.enum(CHECK_TIER),
    ok: z.boolean(),
    summary: z.string(),
  }),
]);

const UnknownEventSchema = z.looseObject({
  ...StampFields,
  type: z.string().refine((type) => !TENPORT_EVENT_TYPES.includes(type)),
});

const LoggedEventSchema = z.union([TenportEventSchema, UnknownEventSchema]);

export type LoggedEvent = z.infer<typeof LoggedEventSchema>;

export function readLoggedEvent(text: string): LoggedEvent | undefined {
  const result = jsons.check(LoggedEventSchema, text);
  return result.ok ? result.value : undefined;
}

export function readOutboxEvent(text: string): unknown {
  return jsons.parse(text);
}

const EVENT_FILE_EXTENSION = ".json";

function eventFile(dir: string, id: string): string {
  return path.join(dir, `${id}${EVENT_FILE_EXTENSION}`);
}

export function eventLogDir(taskDir: string): string {
  return path.join(taskDir, "events");
}

export function eventLogFile(eventLog: string, id: string): string {
  return eventFile(eventLog, id);
}

export function outboxDir(projectHome: string): string {
  return path.join(projectHome, "outbox");
}

export function outboxEventFile(outbox: string, id: string): string {
  return eventFile(outbox, id);
}

export function isOutboxEventFile(name: string): boolean {
  return name.endsWith(EVENT_FILE_EXTENSION);
}
