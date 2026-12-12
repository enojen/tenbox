import { ensure } from "./ensure.ts";
import { find } from "./find.ts";
import { get } from "./get.ts";
import { findHead, getHead } from "./head.ts";
import { remove } from "./remove.ts";

export type { BranchDeleteState, WorktreeRemoveState } from "./remove.ts";

export const worktrees = { ensure, find, findHead, get, getHead, remove };
