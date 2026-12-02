import path from "node:path";
import type { ProjectId, TaskId } from "./ids.ts";
import { projectHome } from "./projects.ts";

export const TASK_DIR_LINK = ".tenbox";

export function taskDir(tenboxHome: string, projectId: ProjectId, id: TaskId): string {
  return path.join(projectHome(tenboxHome, projectId), id);
}

export function taskDirLink(taskWorktree: string): string {
  return path.join(taskWorktree, TASK_DIR_LINK);
}

export function overrideFile(dir: string): string {
  return path.join(dir, "override.yaml");
}

export function checksFile(dir: string): string {
  return path.join(dir, "checks.json");
}

export function checksFullFile(dir: string): string {
  return path.join(dir, "checks-full.json");
}

export function checkLogsDir(dir: string): string {
  return path.join(dir, "checks");
}

export function checkLogFile(dir: string, check: string): string {
  return path.join(checkLogsDir(dir), `${check}.log`);
}
