import { TenboxError } from "./index.ts";

export function taskInProgressError(id: string, branch: string): TenboxError {
  return new TenboxError(
    `${id} is in progress elsewhere: origin has the branch ${branch}; run: tenbox start ${id} --force to start anyway`,
    "task-in-progress",
    { branch },
  );
}

export function startedOnClusterError(id: string): TenboxError {
  return new TenboxError(
    `${id} is started already, so it cannot start again. When its worker stopped, run: tenbox next ${id}. When that starts nothing because the PR is open, correct the code in a new task: tenbox task new, then tenbox start <new task> --cluster --base <branch of ${id}>`,
    "task-in-progress",
  );
}

export function taskWaitingError(id: string, waitedTask: string): TenboxError {
  return new TenboxError(
    `task ${id} waits for ${waitedTask}, which is not closed`,
    "task-waiting",
    { waited_task: waitedTask },
  );
}

export function unknownStepError(step: string): TenboxError {
  return new TenboxError(
    `this Tenbox does not know the step "${step}": update Tenbox`,
    "unknown-step",
    { step },
  );
}

export function taskNotClosedError(id: string, reason: string): TenboxError {
  return new TenboxError(`Tenport did not close task ${id}: ${reason}`, "task-not-closed");
}
