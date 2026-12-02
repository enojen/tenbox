import { ensure } from "./ensure.ts";
import { get } from "./get.ts";
import { remove } from "./remove.ts";

export type { BranchDeleteState, WorktreeRemoveState } from "./remove.ts";

export const worktrees = { ensure, get, remove };
