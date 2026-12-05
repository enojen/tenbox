import { expect, test } from "bun:test";
import { checkLogFile, checkLogsDir, overrideFile, taskDirLink } from "./taskDirs.ts";

test("the files of a task dir, reached through .tenbox in the task worktree", () => {
  const dir = taskDirLink("/wt/app/T-1");
  expect(dir).toBe("/wt/app/T-1/.tenbox");
  expect(overrideFile(dir)).toBe("/wt/app/T-1/.tenbox/override.yaml");
});

test("the task dir holds one log per check", () => {
  const dir = taskDirLink("/wt/app/T-1");
  expect(checkLogsDir(dir)).toBe("/wt/app/T-1/.tenbox/checks");
  expect(checkLogFile(dir, "lint")).toBe("/wt/app/T-1/.tenbox/checks/lint.log");
});
