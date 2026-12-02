import { TenboxError } from "./index.ts";

export function noChecksError(): TenboxError {
  return new TenboxError("no checks: in tenbox.yaml; add one", "no-checks");
}

export function noHeadError(taskWorktree: string): TenboxError {
  return new TenboxError(`${taskWorktree} has no commit yet; commit first`, "no-head");
}
