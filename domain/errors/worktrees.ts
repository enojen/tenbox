import { TenboxError } from "./index.ts";

export function noWorktreeError(id: string): TenboxError {
  return new TenboxError(`no worktree for ${id}; run: tenbox start ${id}`, "no-worktree");
}

export function notWorktreeError(taskWorktree: string): TenboxError {
  return new TenboxError(`${taskWorktree} exists but is not a git worktree`, "not-worktree");
}

export function noBaseError(base: string): TenboxError {
  return new TenboxError(`base ${base} not found; pass --base <branch>`, "no-base");
}

export function dirtyBeforeCloseError(taskWorktree: string): TenboxError {
  return new TenboxError(
    `${taskWorktree} has uncommitted changes; commit them or pass --force`,
    "dirty-worktree",
  );
}

export function dirtyBeforePullRequestError(taskWorktree: string): TenboxError {
  return new TenboxError(
    `${taskWorktree} has uncommitted changes; commit them, run tenbox done, then tenbox pr`,
    "dirty-worktree",
  );
}

export function inTaskWorktreeError(taskWorktree: string): TenboxError {
  return new TenboxError(
    `run tenbox close outside ${taskWorktree}; it removes that directory`,
    "in-task-worktree",
  );
}

export interface UnmergedInput {
  branch: string;
  reason: string;
}

export function unmergedError(input: UnmergedInput): TenboxError {
  const { branch, reason } = input;
  return new TenboxError(
    `${branch} is not merged: ${reason}; merge it or pass --force`,
    "unmerged",
  );
}

export function noPullRequestError(task: string): TenboxError {
  return new TenboxError(
    `Tenport has no pull request of task ${task}; open it with tenbox pr or pass --force`,
    "no-pull-request",
  );
}
