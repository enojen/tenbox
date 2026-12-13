import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { git } from "../infra/git.ts";
import { tenbox } from "../test/cli.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";
import { foldedTaskOf } from "../test/tenport.ts";

const USAGE_EXIT = 2;

let project: TempProject;
let taskWorktree: string;

beforeEach(async () => {
  project = await makeTempProject({ "tenbox.yaml": "project: demo\n" });
  await tenbox(["start", "T-1", "--no-claude", "--no-setup"], project.mainDir);
  taskWorktree = path.join(project.wtRoot, "demo", "T-1");
});

afterEach(async () => {
  await project.remove();
});

test("status prints the step, the gaps and the open card that Tenport answers for HEAD, and the context", async () => {
  const card = {
    card: "019a0000-0000-7000-8000-00000000ca7d",
    question: "Which one?",
    options: ["a"],
  };
  project.tenport.setFoldedTask(
    foldedTaskOf({
      step: "none",
      gaps: ["proof", "review"],
      unproved: ["b"],
      card,
      state: { intent: { goal: "g", behaviours: ["b"], new_files: [] } },
    }),
  );
  const head = await git.run(["rev-parse", "HEAD"], taskWorktree);

  const run = await tenbox(["status", "T-1"], taskWorktree);

  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({
    ok: true,
    task: "T-1",
    step: "none",
    missing: ["proof", "review"],
    card,
  });
  expect(run.json.context).toContain("- b (no proof yet)");
  expect(run.json.context).toContain("Open card 019a0000-0000-7000-8000-00000000ca7d: Which one?");
  const stateQueries = project.tenport
    .requests()
    .filter((sent) => sent.path === "/tasks/T-1/state");
  const asked = stateQueries.at(-1);
  const query = new URLSearchParams(asked?.query);
  expect(Object.fromEntries(query)).toMatchObject({ head, clean: "true", full_checks: "false" });
});

test("status prints the events of the task as Tenport gives them, with the base of task.started", async () => {
  await tenbox(["record", "note", "T-1", "--text", "n"], taskWorktree);
  const run = await tenbox(["status", "T-1"], taskWorktree);
  expect(run.json.events).toEqual(project.tenport.storedEvents);
  expect(run.json.events).toMatchObject([
    { type: "task.started", base: "main" },
    { type: "note.added", text: "n" },
  ]);
});

test("status prints the Try record as a try.written event, which the reviewer reads", async () => {
  await tenbox(["try", "write", "T-1", "--none", "--reason", "no HTTP change"], taskWorktree);
  const run = await tenbox(["status", "T-1"], taskWorktree);
  expect(run.json.events).toContainEqual(
    expect.objectContaining({ type: "try.written", none: true, reason: "no HTTP change" }),
  );
});

test("status without an id is a usage error", async () => {
  const run = await tenbox(["status"], taskWorktree);
  expect(run.exitCode).toBe(USAGE_EXIT);
});
