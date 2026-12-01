import { expect, test } from "bun:test";
import { outboxDir, outboxEvent, outboxEventFile, taskStarted } from "./event.ts";
import { projectId, taskId } from "./ids.ts";

const TITLE_MAX_CHARS = 200;
const task = { project: projectId("k7f3qa"), task: taskId("TEN-1") };

test("a started task keeps a trimmed title", () => {
  const body = taskStarted({ ...task, title: "  Login page " });
  expect(body).toEqual({
    type: "task.started",
    project: "k7f3qa",
    task: "TEN-1",
    title: "Login page",
  });
});

test("an empty title and a missing title are left out", () => {
  const blank = taskStarted({ ...task, title: "   " });
  const missing = taskStarted({ ...task, title: undefined });
  expect(blank).toEqual({ type: "task.started", project: "k7f3qa", task: "TEN-1" });
  expect(missing).toEqual(blank);
});

test("a long title is cut to the characters Tenport keeps", () => {
  const body = taskStarted({ ...task, title: "ç".repeat(TITLE_MAX_CHARS + 1) });
  expect(body).toHaveProperty("title", "ç".repeat(TITLE_MAX_CHARS));
});

test("an outbox event is any JSON, and a text that is not JSON is undefined", () => {
  expect(outboxEvent('{"type":"task.paused"}\n')).toEqual({ type: "task.paused" });
  expect(outboxEvent("{not json")).toBeUndefined();
});

test("the outbox of a project holds one file per event", () => {
  const outbox = outboxDir("/h/.tenbox/k7f3qa");
  expect(outbox).toBe("/h/.tenbox/k7f3qa/outbox");
  expect(outboxEventFile(outbox, "e1")).toBe("/h/.tenbox/k7f3qa/outbox/e1.json");
});
