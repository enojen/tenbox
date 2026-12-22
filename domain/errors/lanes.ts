import { TenboxError } from "./index.ts";

export function notInLaneDirError(dir: string): TenboxError {
  return new TenboxError(
    `${dir} is not a lane dir; run this command in the lane dir that tenbox lane open made`,
    "not-in-lane-dir",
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
