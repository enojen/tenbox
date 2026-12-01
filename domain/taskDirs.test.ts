import { expect, test } from "bun:test";
import { projectId, taskId } from "./ids.ts";
import {
  checkLogFile,
  checkLogsDir,
  checksFile,
  checksFullFile,
  outboxDir,
  outboxEventFile,
  overrideFile,
  projectDir,
  projectFile,
  taskDir,
  taskFile,
  taskMdFile,
  tenboxDir,
} from "./taskDirs.ts";

test("projectDir and taskDir sit under the Tenbox home, by project id", () => {
  const project = projectDir("/h/.tenbox", projectId("k7f3qa"));
  expect(project).toBe("/h/.tenbox/k7f3qa");
  expect(projectFile(project)).toBe("/h/.tenbox/k7f3qa/project.json");
  expect(taskDir("/h/.tenbox", projectId("k7f3qa"), taskId("T-1"))).toBe("/h/.tenbox/k7f3qa/T-1");
});

test("the outbox of a project holds one file per event", () => {
  const outbox = outboxDir("/h/.tenbox/k7f3qa");
  expect(outbox).toBe("/h/.tenbox/k7f3qa/outbox");
  expect(outboxEventFile(outbox, "e1")).toBe("/h/.tenbox/k7f3qa/outbox/e1.json");
});

test("the files of a task dir, reached through .tenbox in the task worktree", () => {
  const dir = tenboxDir("/wt/app/T-1");
  expect(dir).toBe("/wt/app/T-1/.tenbox");
  expect([taskFile(dir), taskMdFile(dir), overrideFile(dir)]).toEqual([
    "/wt/app/T-1/.tenbox/task.json",
    "/wt/app/T-1/.tenbox/task.md",
    "/wt/app/T-1/.tenbox/override.yaml",
  ]);
});

test("the task dir holds the check results and one log per check", () => {
  const dir = tenboxDir("/wt/app/T-1");
  expect(checksFile(dir)).toBe("/wt/app/T-1/.tenbox/checks.json");
  expect(checksFullFile(dir)).toBe("/wt/app/T-1/.tenbox/checks-full.json");
  expect(checkLogsDir(dir)).toBe("/wt/app/T-1/.tenbox/checks");
  expect(checkLogFile(dir, "lint")).toBe("/wt/app/T-1/.tenbox/checks/lint.log");
});
