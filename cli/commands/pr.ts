import { noHeadError } from "../../domain/errors/checks.ts";
import { noGateError } from "../../domain/errors/events.ts";
import { dirtyBeforePullRequestError } from "../../domain/errors/worktrees.ts";
import {
  type Finding,
  type FoldedState,
  foldEvents,
  type NewWord,
  newWords,
  type Proof,
  type Review,
  reviewItemLine,
  type TryRun,
} from "../../domain/events.ts";
import type { TaskId } from "../../domain/ids.ts";
import { taskDirLink } from "../../domain/taskDirs.ts";
import { events } from "../application/events.ts";
import { git } from "../infra/git.ts";
import { HTTP_STATUS } from "../infra/http.ts";
import { tenport } from "../infra/tenport.ts";
import { getWorktreeTask } from "./record.ts";
import { PULL_REQUEST_STATE, type PullRequestResult } from "./results.ts";

export interface PullRequestInput {
  id: TaskId;
  ready: boolean;
}

export async function openPullRequest(input: PullRequestInput): Promise<PullRequestResult> {
  const { id, ready } = input;
  const { taskWorktree, task } = await getWorktreeTask(id);
  const head = await getCleanHead(taskWorktree);
  const logged = await events.list({ taskDir: taskDirLink(taskWorktree), task });
  const state = foldEvents(logged);
  if (!state.gates.includes(head)) throw noGateError(head);
  const description = pullRequestDescription(state);
  const answer = await tenport.openPullRequest({ ...task, description, ready });
  const { number, url, draft } = answer.value;
  const created = answer.status === HTTP_STATUS.created;
  const pullRequestState = created ? PULL_REQUEST_STATE.created : PULL_REQUEST_STATE.updated;
  return { ok: true, task: id, state: pullRequestState, pr: { number, url, draft } };
}

async function getCleanHead(taskWorktree: string): Promise<string> {
  const dirty = await git.hasChanges(taskWorktree);
  if (dirty) throw dirtyBeforePullRequestError(taskWorktree);
  const head = await git.findCommit(taskWorktree, "HEAD");
  if (head === null) throw noHeadError(taskWorktree);
  return head;
}

function pullRequestDescription(state: FoldedState): string {
  return [
    section("Intent", intentLines(state)),
    section("Decisions", listLines(state.decisions, "No decision was recorded.")),
    section("Proofs", listLines(state.proofs.map(proofLine), "No proof was recorded.")),
    section("New words", listLines(newWords(state).map(newWordLine), "No new words.")),
    section("Try", tryLines(state)),
    section("Review", reviewLines(state.reviews)),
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

function newWordLine(newWord: NewWord): string {
  return `${code(newWord.word)}: ${newWord.meaning}`;
}

function reviewLines(reviews: Review[]): string[] {
  const last = reviews.at(-1);
  if (last === undefined) return ["No review was recorded."];
  return [
    `Reviews: ${reviews.length}.`,
    ...lastReviewText(last),
    ...titledList("Open items of the last review:", last.items.map(reviewItemLine)),
    ...titledList("Findings outside the task:", last.findings.map(findingLine)),
  ];
}

function lastReviewText(review: Review): string[] {
  if (review.text === undefined) return [];
  const quoted = review.text.split("\n").map((line) => `> ${line}`);
  return ["", "The last review ended without a JSON block. Its text:", ...quoted];
}

function findingLine(finding: Finding): string {
  const { title, why, what, done } = finding;
  return `${title}. Why: ${why} What: ${what} Done when: ${done}`;
}

function tryLines(state: FoldedState): string[] {
  const { tryRecord } = state;
  if (tryRecord === null) return ["No Try record was written."];
  if (!("scenarios" in tryRecord)) return [`No Try: ${tryRecord.reason}`];
  return ["Scenarios:", ...bullets(tryRecord.scenarios), "", ...tryRunLines(state.tryRuns.at(-1))];
}

function tryRunLines(run: TryRun | undefined): string[] {
  if (run === undefined) return ["No Try run was recorded."];
  const warnings = run.warnings ?? [];
  if (run.ok) return greenTryRunLines(warnings);
  const failed = [`Try run: failed with ${run.errors.length} errors:`, ...bullets(run.errors)];
  if (warnings.length === 0) return failed;
  return [...failed, "", "Warnings:", ...bullets(warnings)];
}

function greenTryRunLines(warnings: string[]): string[] {
  if (warnings.length === 0) return ["Try run: green."];
  const counted = warnings.length === 1 ? "1 warning" : `${warnings.length} warnings`;
  return [`Try run: green, with ${counted}:`, ...bullets(warnings)];
}

function code(text: string): string {
  return `\`${text}\``;
}
