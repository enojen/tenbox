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

export function unmergedError(branch: string, base: string): TenboxError {
  return new TenboxError(
    `${branch} has changes that are not on ${base}; merge it or pass --force`,
    "unmerged",
  );
}

export interface MergeCommitInput {
  branch: string;
  base: string;
  reason: string;
}

export function mergeCommitError(input: MergeCommitInput): TenboxError {
  const { branch, base, reason } = input;
  return new TenboxError(
    `${branch} was merged as a merge commit and ${reason}; push the work to ${base} or fix the fetch, then close again (--force skips every check)`,
    "merge-commit",
  );
}
