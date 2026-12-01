import path from "node:path";
import type { TaskId } from "./ids.ts";
import { fillNameTemplate, type Names } from "./manifests.ts";

export function taskWorktreeDir(wtRoot: string, projectName: string, id: TaskId): string {
  return path.join(wtRoot, projectName, id);
}

export const EXCLUDED_PATHS: readonly string[] = [
  ".tenbox",
  ".claude/worktrees/",
  ".claude/settings.local.json",
];

export function taskBranch(names: Names, id: TaskId): string {
  return fillNameTemplate(names.branch, id);
}
