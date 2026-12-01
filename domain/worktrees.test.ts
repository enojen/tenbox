import { expect, test } from "bun:test";
import { taskId } from "./ids.ts";
import { NamesSchema } from "./manifests.ts";
import { taskBranch, taskWorktreeDir } from "./worktrees.ts";

test("taskWorktreeDir sits next to main", () => {
  expect(taskWorktreeDir("/home/u/wt", "tenbox-demo", taskId("DEMO-1"))).toBe(
    "/home/u/wt/tenbox-demo/DEMO-1",
  );
});

test("taskBranch fills the default template and a custom one", () => {
  const custom = NamesSchema.parse({ branch: "task/{id}-work" });
  expect(taskBranch(NamesSchema.parse({}), taskId("TEN-1"))).toBe("feat/TEN-1");
  expect(taskBranch(custom, taskId("TEN-1"))).toBe("task/TEN-1-work");
});
