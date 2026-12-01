import { TenboxError } from "./index.ts";

/* Errors of a task's place and run: its worktree, setup, background session, wait. */

export function noWorktreeError(id: string): TenboxError {
  return new TenboxError(`no worktree for ${id}; run: tenbox start ${id}`, "no-worktree");
}

export function noSessionError(id: string): TenboxError {
  return new TenboxError(`${id} has no background session; run: tenbox start ${id}`, "no-session");
}

export function setupError(exitCode: number, cmd: string, output: string): TenboxError {
  return new TenboxError(`setup failed (exit ${exitCode}): ${cmd}`, "setup", { output });
}

/** Another run works on the task: its branch is on `origin`, maybe with an open PR. */
export function taskInProgressError(id: string, branch: string, pr: string | null): TenboxError {
  const prText = pr === null ? "" : ` and the open PR ${pr}`;
  return new TenboxError(
    `${id} is in progress elsewhere: origin has the branch ${branch}${prText}; run: tenbox start ${id} --force to start anyway`,
    "task-in-progress",
    { branch, pr },
  );
}
