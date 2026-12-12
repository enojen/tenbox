import path from "node:path";
import type { TaskId } from "./ids.ts";
import { fillNameTemplate, type Names } from "./manifests.ts";
import { TASK_DIR_LINK } from "./taskDirs.ts";

export function taskWorktreeDir(wtRoot: string, projectName: string, id: TaskId): string {
  return path.join(wtRoot, projectName, id);
}

export interface WorktreeHead {
  head: string;
  clean: boolean;
}

export const EXCLUDED_PATTERNS: readonly string[] = [TASK_DIR_LINK, ".claude/worktrees/"];

export function taskBranch(names: Names, id: TaskId): string {
  return fillNameTemplate(names.branch, id);
}
