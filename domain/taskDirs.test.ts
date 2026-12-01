import { expect, test } from "bun:test";
import { projectId, taskId } from "./ids.ts";
import {
  checkLogFile,
  checkLogsDir,
  checksFile,
  checksFullFile,
  overrideFile,
  taskDir,
  taskDirLink,
} from "./taskDirs.ts";

test("taskDir sits under the Tenbox home, by project id", () => {
  expect(taskDir("/h/.tenbox", projectId("k7f3qa"), taskId("T-1"))).toBe("/h/.tenbox/k7f3qa/T-1");
});

test("the files of a task dir, reached through .tenbox in the task worktree", () => {
  const dir = taskDirLink("/wt/app/T-1");
  expect(dir).toBe("/wt/app/T-1/.tenbox");
  expect(overrideFile(dir)).toBe("/wt/app/T-1/.tenbox/override.yaml");
});

test("the task dir holds the check results and one log per check", () => {
  const dir = taskDirLink("/wt/app/T-1");
  expect(checksFile(dir)).toBe("/wt/app/T-1/.tenbox/checks.json");
  expect(checksFullFile(dir)).toBe("/wt/app/T-1/.tenbox/checks-full.json");
  expect(checkLogsDir(dir)).toBe("/wt/app/T-1/.tenbox/checks");
  expect(checkLogFile(dir, "lint")).toBe("/wt/app/T-1/.tenbox/checks/lint.log");
});
