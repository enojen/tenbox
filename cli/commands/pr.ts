import { noHeadError } from "../../domain/errors/checks.ts";
import { noGateError } from "../../domain/errors/events.ts";
import { dirtyBeforePrError } from "../../domain/errors/worktrees.ts";
import { type FoldedState, foldEvents, type Proof } from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { git } from "../infra/git.ts";
import { HTTP_STATUS } from "../infra/http.ts";
import { tenport } from "../infra/tenport.ts";
import { getWorktreeTask } from "./record.ts";
import { PR_STATE, type PrResult } from "./results.ts";

export interface PrInput {
  id: TaskId;
  ready: boolean;
}

export async function openPr(input: PrInput): Promise<PrResult> {
  const { id, ready } = input;
  const { taskWorktree, task } = await getWorktreeTask(id);
  const head = await getCleanHead(taskWorktree);
  const logged = await events.list({ taskDir: taskDirLink(taskWorktree), task });
  const state = foldEvents(logged);
  if (!state.gates.includes(head)) throw noGateError(head);
  const description = prDescription(state);
  const answer = await tenport.openPullRequest({ ...task, description, ready });
  const { number, url, draft } = answer.value;
  const created = answer.status === HTTP_STATUS.created;
  const prState = created ? PR_STATE.created : PR_STATE.updated;
  return { ok: true, task: id, state: prState, pr: { number, url, draft } };
}

async function getCleanHead(taskWorktree: string): Promise<string> {
  const dirty = await git.hasChanges(taskWorktree);
  if (dirty) throw dirtyBeforePrError(taskWorktree);
  const head = await git.findCommit(taskWorktree, "HEAD");
  if (head === null) throw noHeadError(taskWorktree);
  return head;
}

function prDescription(state: FoldedState): string {
  return [
    section("Intent", intentLines(state)),
    section("Decisions", listLines(state.decisions, "No decision was recorded.")),
    section("Proofs", listLines(state.proofs.map(proofLine), "No proof was recorded.")),
    section("New words", ["No new words: Tenbox does not record them yet."]),
    section("Try", [tryLine(state)]),
    section("Review", ["No review: Tenbox does not record the review yet."]),
  ].join("\n\n");
}

function section(title: string, lines: string[]): string {
  return [`## ${title}`, "", ...lines].join("\n");
}

function intentLines(state: FoldedState): string[] {
  const { intent } = state;
  if (intent === null) return ["No intent was recorded."];
  return [
    intent.goal,
    ...titledList("Behaviours:", intent.behaviours),
    ...titledList("New files:", intent.new_files.map(code)),
  ];
}

function titledList(title: string, items: string[]): string[] {
  if (items.length === 0) return [];
  return ["", title, ...bullets(items)];
}

function listLines(items: string[], none: string): string[] {
  return items.length === 0 ? [none] : bullets(items);
}

function bullets(items: string[]): string[] {
  return items.map((item) => `- ${item}`);
}

function proofLine(proof: Proof): string {
  const { behaviour, file, test, failure } = proof;
  return `${behaviour}: ${code(test)} in ${code(file)}; before the change it failed: ${failure}`;
}

function tryLine(state: FoldedState): string {
  const { tryRecord } = state;
  return tryRecord === null ? "No Try record was written." : `No Try: ${tryRecord.reason}`;
}

function code(text: string): string {
  return `\`${text}\``;
}
