import { expect, test } from "bun:test";
import {
  checkLogFile,
  checkLogsDir,
  checksFile,
  checksFullFile,
  overrideFile,
  taskDirLink,
} from "./taskDirs.ts";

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
