import { expect, test } from "bun:test";
import { taskId } from "./ids.ts";
import {
  labelsIntoBody,
  newTaskOf,
  oldestFirst,
  parseTaskDraftFlags,
  parseTaskDraftJson,
  readTaskFile,
  renderTaskMd,
  type Task,
  type TaskDraft,
  type TaskFile,
  taskFileOf,
} from "./tasks.ts";

test("renderTaskMd", () => {
  const md = renderTaskMd({
    id: taskId("T-1"),
    title: "Cancel",
    description: "",
    url: "",
    tracker: "none",
    comments: [],
  });
  expect(md).toBe("# T-1 · Cancel\n\ntracker: none\nurl: -\n\n(no description)\n");
});

test("taskFileOf keeps the title and gives a task without url a null url", () => {
  const task: Task = {
    id: taskId("T-1"),
    title: "Cancel",
    description: "d",
    url: "",
    tracker: "none",
    comments: [],
  };
  expect(taskFileOf(task)).toEqual({
    id: "T-1",
    title: "Cancel",
    status: "started",
    tracker: "none",
    url: null,
  });
  expect(taskFileOf({ ...task, url: "https://x/T-1" }).url).toBe("https://x/T-1");
});

test("readTaskFile reads task.json and refuses anything else with bad-file", () => {
  const file: TaskFile = { id: "T-1", title: "y", status: "todo", tracker: "none", url: null };
  const at = "/t/.tenbox/task.json";
  expect(readTaskFile(JSON.stringify(file), at)).toEqual(file);
  expect(() => readTaskFile('{"id":"T-1"}', at)).toThrow(
    expect.objectContaining({ code: "bad-file" }),
  );
  expect(() => readTaskFile("not json", at)).toThrow(expect.objectContaining({ code: "bad-file" }));
});

test("renderTaskMd appends the comments in order, each with author and date", () => {
  const md = renderTaskMd({
    id: taskId("T-1"),
    title: "Cancel",
    description: "d",
    url: "",
    tracker: "clickup",
    comments: [
      { author: "ann", date: "2026-01-01T00:00:00.000Z", body: "first" },
      { author: "bob", date: "2026-01-02T00:00:00.000Z", body: "second" },
    ],
  });
  expect(md).toBe(
    "# T-1 · Cancel\n\ntracker: clickup\nurl: -\n\nd\n" +
      "\n## Comments\n\n### ann · 2026-01-01T00:00:00.000Z\n\nfirst\n" +
      "\n### bob · 2026-01-02T00:00:00.000Z\n\nsecond\n",
  );
});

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
    body: [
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
  expect(task.body.endsWith("\n\nFound by task TEN-301 on tenbox 6a5aae0.")).toBe(true);
});

test("newTaskOf with an origin without a tenbox commit names only the task", () => {
  const task = newTaskOf(draft, { task: "T-1", tenbox: null });
  expect(task.body.endsWith("\n\nFound by task T-1.")).toBe(true);
});

test("newTaskOf with an origin without a task names only the tenbox commit", () => {
  const task = newTaskOf(draft, { task: null, tenbox: "6a5aae0" });
  expect(task.body.endsWith("\n\nFound on tenbox 6a5aae0.")).toBe(true);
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

test("labelsIntoBody moves the labels to the first line of the body; none stays as it is", () => {
  const task = { title: "T", body: "**Why**\nx", labels: ["bug", "agent"] };
  expect(labelsIntoBody(task)).toEqual({
    title: "T",
    body: "Suggested labels: bug, agent\n\n**Why**\nx",
    labels: [],
  });
  const bare = { title: "T", body: "b", labels: [] };
  expect(labelsIntoBody(bare)).toBe(bare);
});

test("oldestFirst sorts the comments by their ISO 8601 date and keeps the input as it is", () => {
  const newer = { author: "a", date: "2026-02-01T00:00:00Z", body: "second" };
  const older = { author: "b", date: "2026-01-01T00:00:00Z", body: "first" };
  const comments = [newer, older];
  expect(oldestFirst(comments)).toEqual([older, newer]);
  expect(comments).toEqual([newer, older]);
});
