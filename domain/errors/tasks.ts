import { TenboxError } from "./index.ts";

export function noWorktreeError(id: string): TenboxError {
  return new TenboxError(`no worktree for ${id}; run: tenbox start ${id}`, "no-worktree");
}

export function noSessionError(id: string): TenboxError {
  return new TenboxError(`${id} has no background session; run: tenbox start ${id}`, "no-session");
}

export function setupError(exitCode: number, cmd: string, output: string): TenboxError {
  return new TenboxError(`setup failed (exit ${exitCode}): ${cmd}`, "setup", { output });
}

export function taskInProgressError(id: string, branch: string): TenboxError {
  return new TenboxError(
    `${id} is in progress elsewhere: origin has the branch ${branch}; run: tenbox start ${id} --force to start anyway`,
    "task-in-progress",
    { branch },
  );
}
