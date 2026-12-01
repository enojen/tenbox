import { expect, test } from "bun:test";
import { taskId } from "./ids.ts";
import { NamesSchema } from "./manifests.ts";
import { sessionName, taskBranch, taskWorktreeDir } from "./worktrees.ts";

test("taskWorktreeDir sits next to main", () => {
  expect(taskWorktreeDir("/home/u/wt", "tenbox-demo", taskId("DEMO-1"))).toBe(
    "/home/u/wt/tenbox-demo/DEMO-1",
  );
});

const defaults = NamesSchema.parse({});

test("derives names from the defaults", () => {
  expect(taskBranch(defaults, taskId("TEN-1"))).toBe("feat/TEN-1");
  expect(sessionName(defaults, taskId("TEN-1"))).toBe("tenbox-TEN-1");
});

test("derives names from custom templates", () => {
  const names = NamesSchema.parse({ branch: "task/{id}-work", session: "{id}" });
  expect(taskBranch(names, taskId("TEN-1"))).toBe("task/TEN-1-work");
  expect(sessionName(names, taskId("TEN-1"))).toBe("TEN-1");
});
