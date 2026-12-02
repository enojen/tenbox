import type { Project } from "../../../domain/projects.ts";
import { files } from "../../infra/files.ts";
import { git } from "../../infra/git.ts";

const WORKTREE_REMOVE_STATE = { removed: "removed", skipped: "skipped" } as const;

export type WorktreeRemoveState =
  (typeof WORKTREE_REMOVE_STATE)[keyof typeof WORKTREE_REMOVE_STATE];

const BRANCH_DELETE_STATE = { deleted: "deleted", skipped: "skipped" } as const;

export type BranchDeleteState = (typeof BRANCH_DELETE_STATE)[keyof typeof BRANCH_DELETE_STATE];

interface WorktreeRemoval {
  project: Project;
  taskWorktree: string;
  branch: string;
}

interface RemoveStates {
  worktree: WorktreeRemoveState;
  branch: BranchDeleteState;
}

export async function remove(removal: WorktreeRemoval): Promise<RemoveStates> {
  const { project, taskWorktree, branch } = removal;
  const worktree = await removeWorktree(project.mainDir, taskWorktree);
  await git.pruneWorktrees(project.mainDir);
  const branchState = await deleteBranch(project.mainDir, branch);
  return { worktree, branch: branchState };
}

async function removeWorktree(mainDir: string, taskWorktree: string): Promise<WorktreeRemoveState> {
  const exists = await files.isDir(taskWorktree);
  if (!exists) return WORKTREE_REMOVE_STATE.skipped;
  await git.removeWorktree(mainDir, taskWorktree);
  return WORKTREE_REMOVE_STATE.removed;
}

async function deleteBranch(mainDir: string, branch: string): Promise<BranchDeleteState> {
  const exists = await git.branchExists(mainDir, branch);
  if (!exists) return BRANCH_DELETE_STATE.skipped;
  await git.deleteBranch(mainDir, branch);
  return BRANCH_DELETE_STATE.deleted;
}
