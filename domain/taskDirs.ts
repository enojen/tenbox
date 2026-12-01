import path from "node:path";
import type { ProjectId, TaskId } from "./ids.ts";

/*
 * Every path under the Tenbox home. The readers and schemas of these files live in the file
 * of their concept: `readTaskFile` in tasks.ts, `readCheckResult` in checks.ts.
 *
 * ~/.tenbox/<project id>/          projectDir
 *   project.json                   projectFile
 *   outbox/<event id>.json         outboxDir, outboxEventFile
 *   <id>/                          taskDir; `.tenbox` in the task worktree links here
 *     task.json  task.md           taskFile, taskMdFile
 *     override.yaml                overrideFile
 *     checks.json                  checksFile
 *     checks-full.json             checksFullFile
 *     checks/<name>.log            checkLogsDir, checkLogFile
 */

/** `~/.tenbox/<project id>`: holds `project.json` and the task dirs. */
export function projectDir(tenboxHome: string, id: ProjectId): string {
  return path.join(tenboxHome, id);
}

/** `project.json` in a project's folder: its id and name. */
export const projectFile = (dir: string): string => path.join(dir, "project.json");

export const outboxDir = (dir: string): string => path.join(dir, "outbox");

export const outboxEventFile = (outbox: string, id: string): string =>
  path.join(outbox, `${id}.json`);

/** `~/.tenbox/<project id>/<id>`: the files of one task; `.tenbox` in its worktree links here. */
export function taskDir(tenboxHome: string, projectId: ProjectId, id: TaskId): string {
  return path.join(projectDir(tenboxHome, projectId), id);
}

/** `.tenbox` in a task worktree: the link to its task dir. */
export const tenboxDir = (taskWorktree: string): string => path.join(taskWorktree, ".tenbox");

/** `task.json` in a `.tenbox/` folder: the task as `tenbox start` saw it. */
export const taskFile = (dir: string): string => path.join(dir, "task.json");
/** `task.md` in a `.tenbox/` folder. */
export const taskMdFile = (dir: string): string => path.join(dir, "task.md");
/** `override.yaml` in a `.tenbox/` folder: the last manifest layer. */
export const overrideFile = (dir: string): string => path.join(dir, "override.yaml");
/** `checks.json` in a `.tenbox/` folder: the last result of the `fast` tier. */
export const checksFile = (dir: string): string => path.join(dir, "checks.json");
/** `checks-full.json` in a `.tenbox/` folder: the last result of the `full` tier. */
export const checksFullFile = (dir: string): string => path.join(dir, "checks-full.json");
/** `checks/` in a `.tenbox/` folder: one log per check. */
export const checkLogsDir = (dir: string): string => path.join(dir, "checks");
/** `checks/<name>.log` in a `.tenbox/` folder: the output of one check. */
export const checkLogFile = (dir: string, check: string): string =>
  path.join(checkLogsDir(dir), `${check}.log`);
