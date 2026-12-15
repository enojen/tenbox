import { TenboxError } from "./index.ts";

export function notInLaneDirError(dir: string): TenboxError {
  return new TenboxError(
    `${dir} is not a lane dir; run this command in the lane dir that tenbox lane open made`,
    "not-in-lane-dir",
  );
}

export function unknownLaneProjectError(project: string): TenboxError {
  return new TenboxError(
    `a task of the lane is in the project ${project}, which Tenport does not list`,
    "no-project",
  );
}

export interface LaneClosure {
  lane: string;
  reason: string;
}

export function laneClosedError(closure: LaneClosure): TenboxError {
  const { lane, reason } = closure;
  return new TenboxError(`the lane ${lane} is closed: ${reason}`, "lane-closed");
}
