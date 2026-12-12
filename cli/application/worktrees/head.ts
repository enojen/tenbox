import { noHeadError } from "../../../domain/errors/checks.ts";
import type { EventTask } from "../../../domain/events.ts";
import type { WorktreeHead } from "../../../domain/worktrees.ts";
import { git } from "../../infra/git.ts";
import { projects } from "../projects.ts";
import { find } from "./find.ts";

export async function getHead(taskWorktree: string): Promise<WorktreeHead> {
  const head = await git.findCommit(taskWorktree, "HEAD");
  if (head === null) throw noHeadError(taskWorktree);
  const dirty = await git.hasChanges(taskWorktree);
  return { head, clean: !dirty };
}

export async function findHead(task: EventTask): Promise<WorktreeHead | null> {
  const taskWorktree = await findOfTask(task);
  if (taskWorktree === null) return null;
  return await getHead(taskWorktree);
}

async function findOfTask(task: EventTask): Promise<string | null> {
  const taskWorktree = await find(task.task);
  if (taskWorktree === null) return null;
  const commonDir = await git.findCommonDir(taskWorktree);
  if (commonDir === null) return null;
  const { manifest } = await projects.get(taskWorktree);
  return manifest.id === task.project ? taskWorktree : null;
}
