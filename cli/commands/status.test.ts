import { afterEach, beforeEach, expect, test } from "bun:test";
import path from "node:path";
import { tenbox } from "../test/cli.ts";
import { writeTaskEvent } from "../test/helpers.ts";
import { makeTempProject, type TempProject } from "../test/tempProject.ts";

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

test("status of a task with an intent and a missing proof prints the step, the gaps and the context", async () => {
  await tenbox(["record", "intent", "T-1", "--goal", "g", "--behaviour", "b"], taskWorktree);
  const run = await tenbox(["status", "T-1"], taskWorktree);
  expect(run.exitCode).toBe(0);
  expect(run.json).toMatchObject({
    ok: true,
    task: "T-1",
    step: "worker",
    missing: ["proof", "fast-check", "review", "try", "note"],
    card: null,
  });
  expect(run.json.context).toContain("Intent: g");
  expect(run.json.context).toContain('Next step: prove "b"');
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

test("status shows the open card and a next step of none", async () => {
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000ca7d",
    type: "card.opened",
    question: "Which one?",
    options: ["a", "b"],
  });
  const run = await tenbox(["status", "T-1"], taskWorktree);
  expect(run.json).toMatchObject({
    step: "none",
    card: {
      card: "019a0000-0000-7000-8000-00000000ca7d",
      question: "Which one?",
      options: ["a", "b"],
    },
  });
  expect(run.json.context).toContain("Open card 019a0000-0000-7000-8000-00000000ca7d: Which one?");
});

test("status shows an answered card with its answer", async () => {
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000ca7d",
    type: "card.opened",
    question: "Which one?",
    options: ["a", "b"],
  });
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-00000000ca7e",
    type: "card.answered",
    card: "019a0000-0000-7000-8000-00000000ca7d",
    answer: "b",
  });
  const run = await tenbox(["status", "T-1"], taskWorktree);
  expect(run.json.context).toContain(
    "Answered card 019a0000-0000-7000-8000-00000000ca7d: Which one? Answer: b",
  );
  expect(run.json.context).not.toContain("Open card");
});

test("status shows the running sessions: started and not stopped", async () => {
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-000000000001",
    type: "session.started",
    session: "s-1",
    source: "startup",
  });
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-000000000002",
    type: "session.started",
    session: "s-2",
    source: "startup",
  });
  writeTaskEvent(project.tenport, {
    id: "019a0000-0000-7000-8000-000000000003",
    type: "session.stopped",
    session: "s-1",
    reason: "other",
  });
  const run = await tenbox(["status", "T-1"], taskWorktree);
  expect(run.json.context).toContain("Running sessions: s-2");
  expect(run.json.context).not.toContain("s-1");
});

test("status without an id is a usage error", async () => {
  const run = await tenbox(["status"], taskWorktree);
  expect(run.exitCode).toBe(USAGE_EXIT);
});
