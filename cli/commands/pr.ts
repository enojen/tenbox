import { noHeadError } from "../../domain/errors/checks.ts";
import { noGateError } from "../../domain/errors/events.ts";
import { dirtyBeforePullRequestError } from "../../domain/errors/worktrees.ts";
import type { TaskId } from "../../domain/ids.ts";
import { git } from "../infra/git.ts";
import { HTTP_STATUS } from "../infra/http.ts";
import { tenport } from "../infra/tenport.ts";
import { getFoldedTask } from "./next.ts";
import { getWorktreeTask } from "./record.ts";
import { PULL_REQUEST_STATE, type PullRequestResult } from "./results.ts";

export interface PullRequestInput {
  id: TaskId;
  ready: boolean;
}

export async function openPullRequest(input: PullRequestInput): Promise<PullRequestResult> {
  const { id, ready } = input;
  const worktreeTask = await getWorktreeTask(id);
  const { taskWorktree, task } = worktreeTask;
  const head = await getCleanHead(taskWorktree);
  const { state } = await getFoldedTask(worktreeTask);
  if (!state.gates.includes(head)) throw noGateError(head);
  const answer = await tenport.openPullRequest({ ...task, ready });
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
