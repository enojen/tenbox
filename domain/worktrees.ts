import path from "node:path";
import type { TaskId } from "./ids.ts";
import { fillNameTemplate, type Names } from "./manifests.ts";
import { TASK_DIR_LINK } from "./taskDirs.ts";

export function taskWorktreeDir(wtRoot: string, projectName: string, id: TaskId): string {
  return path.join(wtRoot, projectName, id);
}

const PATH_END = String.raw`(?![\w-])`;

export function namedTaskWorktree(wtRoot: string, text: string): string | null {
  const worktree = new RegExp(`${RegExp.escape(wtRoot)}/[\\w.-]+/[\\w-]+${PATH_END}`, "g");
  const named = new Set(text.match(worktree));
  const [only] = named;
  return named.size === 1 && only !== undefined ? only : null;
}

export interface WorktreeHead {
  head: string;
  clean: boolean;
}

export const EXCLUDED_PATTERNS: readonly string[] = [TASK_DIR_LINK, ".claude/worktrees/"];

export function taskBranch(names: Names, id: TaskId): string {
  return fillNameTemplate(names.branch, id);
}
