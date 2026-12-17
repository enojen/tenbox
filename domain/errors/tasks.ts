import { TenboxError } from "./index.ts";

export function taskInProgressError(id: string, branch: string): TenboxError {
  return new TenboxError(
    `${id} is in progress elsewhere: origin has the branch ${branch}; run: tenbox start ${id} --force to start anyway`,
    "task-in-progress",
    { branch },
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
