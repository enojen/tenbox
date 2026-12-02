import path from "node:path";
import { shortSha } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import {
  AGENT_LABEL,
  type NewTask,
  newTaskOf,
  parseTaskDraftFlags,
  parseTaskDraftJson,
  type TaskDraft,
  type TaskOrigin,
} from "../../domain/tasks.ts";
import { env } from "../infra/env.ts";
import { files } from "../infra/files.ts";
import { type CreatedIssue, gh, type IssueTarget } from "../infra/gh.ts";
import { git } from "../infra/git.ts";
import { log } from "../infra/log.ts";
import type { ReportResult } from "./results.ts";

/** The repositories a report may go to: `tenbox` for the CLI, roles and workflows, `tenyard` for the cluster. */
const REPORT_REPO = { tenbox: "enojen/tenbox", tenyard: "enojen/tenyard" } as const;

export type ReportRepo = keyof typeof REPORT_REPO;

export const REPORT_REPOS: ReportRepo[] = ["tenbox", "tenyard"];

/** The draft of a report: `--json` as one object, or one flag per section. */
export interface ReportDraftInput {
  json: string | undefined;
  title: string | undefined;
  why: string | undefined;
  what: string | undefined;
  done: string | undefined;
  labels: string[];
}

export interface ReportInput extends ReportDraftInput {
  repo: ReportRepo;
}

/** A report is a bug unless its labels say otherwise. */
const DEFAULT_LABEL = "bug";

const UNKNOWN_COMMIT = "unknown";

/** Writes the draft to Tenbox's own issues, with where it was found and nothing else of the project. */
export async function report(input: ReportInput): Promise<ReportResult> {
  const draft = withDefaultLabel(draftOf(input));
  const origin = await findOrigin();
  const repo = REPORT_REPO[input.repo];
  const issue = await createIssue({ dir: env().cwd, repo }, newTaskOf(draft, origin));
  log(`reported ${repo}#${issue.number} · ${issue.url}`);
  return { ok: true, task: String(issue.number), url: issue.url };
}

/** The draft from `--json` or the flags; inside a Claude Code session it gets the `agent` label. */
function draftOf(input: ReportDraftInput): TaskDraft {
  const draft =
    input.json === undefined ? parseTaskDraftFlags(flagsOf(input)) : parseTaskDraftJson(input.json);
  if (!env().insideClaudeCode || draft.labels.includes(AGENT_LABEL)) return draft;
  return { ...draft, labels: [...draft.labels, AGENT_LABEL] };
}

function flagsOf(input: ReportDraftInput): Record<string, unknown> {
  const { title, why, what, done, labels } = input;
  return { title, why, what, done, labels };
}

/**
 * A label the repository lacks is created first: `gh issue create` refuses an unknown one. A
 * login without push access may set none, so its labels go into the description for a person to set.
 */
async function createIssue(target: IssueTarget, task: NewTask): Promise<CreatedIssue> {
  const allowed = await gh.canLabel(target);
  if (allowed) await ensureLabels(target, task.labels);
  const { title, description, labels } = allowed ? task : labelsIntoDescription(task);
  return await gh.createIssue(target, { title, body: description, labels });
}

function labelsIntoDescription(task: NewTask): NewTask {
  if (task.labels.length === 0) return task;
  const line = `Suggested labels: ${task.labels.join(", ")}`;
  return { title: task.title, description: `${line}\n\n${task.description}`, labels: [] };
}

async function ensureLabels(target: IssueTarget, labels: string[]): Promise<void> {
  const known = await gh.listLabels(target);
  for (const label of labels) {
    if (!known.includes(label)) await gh.createLabel(target, label);
  }
}

/** `agent` is not a kind: a report with no other label is a bug. */
function withDefaultLabel(draft: TaskDraft): TaskDraft {
  const kinds = draft.labels.filter((label) => label !== AGENT_LABEL);
  if (kinds.length > 0) return draft;
  return { ...draft, labels: [DEFAULT_LABEL, ...draft.labels] };
}

/** The task of the worktree the command runs in, if any, and the commit of this tenbox. */
async function findOrigin(): Promise<TaskOrigin> {
  const head = await git.findHead(env().tenboxRoot);
  const tenbox = head === null ? UNKNOWN_COMMIT : shortSha(head);
  const top = await git.findTopLevel(env().cwd);
  const task = await findTaskId(top);
  return { task, tenbox };
}

/** The folder name of a task worktree is its task id; null outside a repository or a task worktree. */
async function findTaskId(worktree: string | null): Promise<string | null> {
  if (worktree === null) return null;
  const isTaskWorktree = await files.exists(taskDirLink(worktree));
  return isTaskWorktree ? path.basename(worktree) : null;
}
