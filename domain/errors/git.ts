import { TenboxError } from "./index.ts";

export function gitFailedError(args: string[], reason: string): TenboxError {
  return new TenboxError(`git ${args.join(" ")} failed: ${reason}`, "git");
}

export function noRepoError(dir: string): TenboxError {
  return new TenboxError(`${dir} is not inside a git repository`, "no-repo");
}
