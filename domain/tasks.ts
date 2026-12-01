import { z } from "zod";
import { badFileError, badInputError, issueLines } from "./errors/index.ts";
import type { TaskId } from "./ids.ts";
import { type TrackerKind, TrackerKindSchema } from "./trackers.ts";
import { jsons } from "./utils.ts";

export interface TaskComment {
  author: string;
  date: string;
  body: string;
}

export interface Task {
  id: TaskId;
  title: string;
  description: string;
  url: string;
  tracker: TrackerKind;
  comments: TaskComment[];
}

export const oldestFirst = (comments: TaskComment[]): TaskComment[] =>
  [...comments].sort((a, b) => a.date.localeCompare(b.date));

export interface NewTask {
  title: string;
  body: string;
  labels: string[];
}

export function labelsIntoBody(task: NewTask): NewTask {
  if (task.labels.length === 0) return task;
  const line = `Suggested labels: ${task.labels.join(", ")}`;
  return { title: task.title, body: `${line}\n\n${task.body}`, labels: [] };
}

/** The states `task.json` `status` holds. */
export const TASK_STATE = {
  started: "started",
  closed: "closed",
} as const;

const TaskFileSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  tracker: TrackerKindSchema,
  url: z.string().nullable(),
});

export type TaskFile = z.infer<typeof TaskFileSchema>;

/** The task in the text of `task.json`; `bad-file` when it is not JSON or does not match. */
export function readTaskFile(text: string, file: string): TaskFile {
  const result = jsons.check(TaskFileSchema, text);
  if (!result.ok) throw badFileError(file, result.issues);
  return result.value;
}

/** The task without its description; a task with no url gets null. */
export function taskFileOf(t: Task): TaskFile {
  return {
    id: t.id,
    title: t.title,
    status: TASK_STATE.started,
    tracker: t.tracker,
    url: t.url || null,
  };
}

/** `.tenbox/task.md`: the task as the agent reads it. */
export function renderTaskMd(t: Task): string {
  const body = t.description.trim() || "(no description)";
  const head = `# ${t.id} · ${t.title}\n\ntracker: ${t.tracker}\nurl: ${t.url || "-"}\n\n${body}\n`;
  return head + renderComments(t.comments);
}

function renderComments(comments: TaskComment[]): string {
  if (comments.length === 0) return "";
  const entries = comments.map((c) => `\n### ${c.author} · ${c.date}\n\n${c.body}\n`);
  return `\n## Comments\n${entries.join("")}`;
}

const TaskDraftSchema = z.object({
  title: z.string().min(1),
  why: z.string().min(1),
  what: z.string().min(1),
  done: z.string().min(1),
  labels: z.array(z.string().min(1)).default([]),
});

export type TaskDraft = z.infer<typeof TaskDraftSchema>;

export const AGENT_LABEL = "agent";

export interface TaskOrigin {
  task: string | null;
  tenbox: string | null;
}

const DRAFT_NAME = "the task";

export function parseTaskDraftFlags(flags: unknown): TaskDraft {
  const parsed = TaskDraftSchema.safeParse(flags);
  if (!parsed.success) throw badInputError(DRAFT_NAME, issueLines(parsed.error));
  return parsed.data;
}

export function parseTaskDraftJson(text: string): TaskDraft {
  const result = jsons.check(TaskDraftSchema, text);
  if (!result.ok) throw badInputError(DRAFT_NAME, result.issues);
  return result.value;
}

export function newTaskOf(draft: TaskDraft, origin?: TaskOrigin): NewTask {
  const sections = [
    `**Why**\n${draft.why}`,
    `**What**\n${draft.what}`,
    `**Done when**\n${draft.done}`,
  ];
  if (origin) sections.push(originLine(origin));
  return { title: draft.title, body: sections.join("\n\n"), labels: draft.labels };
}

function originLine(origin: TaskOrigin): string {
  const found = origin.task === null ? "Found" : `Found by task ${origin.task}`;
  return origin.tenbox === null ? `${found}.` : `${found} on tenbox ${origin.tenbox}.`;
}
