import { TenboxError } from "./index.ts";

export function taskInProgressError(id: string, branch: string): TenboxError {
  return new TenboxError(
    `${id} is in progress elsewhere: origin has the branch ${branch}; run: tenbox start ${id} --force to start anyway`,
    "task-in-progress",
    { branch },
  );
}
