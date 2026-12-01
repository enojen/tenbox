import { expect, test } from "bun:test";
import { newTaskOf, parseTaskDraftFlags, parseTaskDraftJson, type TaskDraft } from "./tasks.ts";

const draft: TaskDraft = {
  title: "Add tenbox login",
  why: "A box has no login.",
  what: "Copy the login to the Secret.",
  done: "A Job runs claude with the login.",
  labels: ["feature"],
};

test("newTaskOf renders the house body: Why, What, Done when", () => {
  expect(newTaskOf(draft)).toEqual({
    title: "Add tenbox login",
    description: [
      "**Why**",
      "A box has no login.",
      "",
      "**What**",
      "Copy the login to the Secret.",
      "",
      "**Done when**",
      "A Job runs claude with the login.",
    ].join("\n"),
    labels: ["feature"],
  });
});

test("newTaskOf with an origin ends the body with the task and the tenbox commit", () => {
  const task = newTaskOf(draft, { task: "TEN-301", tenbox: "6a5aae0" });
  expect(task.description.endsWith("\n\nFound by task TEN-301 on tenbox 6a5aae0.")).toBe(true);
});

test("newTaskOf with an origin without a tenbox commit names only the task", () => {
  const task = newTaskOf(draft, { task: "T-1", tenbox: null });
  expect(task.description.endsWith("\n\nFound by task T-1.")).toBe(true);
});

test("newTaskOf with an origin without a task names only the tenbox commit", () => {
  const task = newTaskOf(draft, { task: null, tenbox: "6a5aae0" });
  expect(task.description.endsWith("\n\nFound on tenbox 6a5aae0.")).toBe(true);
});

test("parseTaskDraftFlags refuses a draft without a section as bad-input, naming it", () => {
  const { why: _why, ...noWhy } = draft;
  expect(() => parseTaskDraftFlags(noWhy)).toThrow(/^the task is not valid: why: /);
  expect(() => parseTaskDraftFlags({ ...draft, done: "" })).toThrow(
    /^the task is not valid: done: /,
  );
});

test("parseTaskDraftFlags takes a draft without labels as one with none", () => {
  const { labels: _labels, ...noLabels } = draft;
  expect(parseTaskDraftFlags(noLabels)).toEqual({ ...draft, labels: [] });
});

test("parseTaskDraftJson reads the --json text; not JSON is bad-input", () => {
  expect(parseTaskDraftJson(JSON.stringify(draft))).toEqual(draft);
  expect(() => parseTaskDraftJson("{")).toThrow("the task is not valid: not JSON");
});
