import { z } from "zod";
import { badInputError, issueLines } from "./errors/index.ts";
import { jsons } from "./utils.ts";

export interface NewTask {
  title: string;
  description: string;
  labels: string[];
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
  return { title: draft.title, description: sections.join("\n\n"), labels: draft.labels };
}

function originLine(origin: TaskOrigin): string {
  const found = origin.task === null ? "Found" : `Found by task ${origin.task}`;
  return origin.tenbox === null ? `${found}.` : `${found} on tenbox ${origin.tenbox}.`;
}
