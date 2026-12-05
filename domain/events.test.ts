import { expect, test } from "bun:test";
import {
  eventLogDir,
  eventLogFile,
  isOutboxEventFile,
  outboxDir,
  outboxEventFile,
  readLoggedEvent,
  readOutboxEvent,
  taskStarted,
} from "./events.ts";
import { projectId, taskId } from "./ids.ts";

const task = { project: projectId("k7f3qa"), task: taskId("TEN-1") };
const stamp = { id: "019a0000-0000-7000-8000-000000000001", at: "2026-12-05T10:00:00.000Z" };
const sha = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

test("a started task sends its project, task id, branch and base", () => {
  const body = taskStarted({ ...task, branch: "feat/TEN-1", base: "main" });
  expect(JSON.stringify(body)).toBe(
    '{"type":"task.started","project":"k7f3qa","task":"TEN-1","branch":"feat/TEN-1","base":"main"}',
  );
});

test("an outbox event is any JSON, and a text that is not JSON is undefined", () => {
  expect(readOutboxEvent('{"type":"task.paused"}\n')).toEqual({ type: "task.paused" });
  expect(readOutboxEvent("{not json")).toBeUndefined();
});

test("the outbox of a project holds one file per event", () => {
  const outbox = outboxDir("/h/.tenbox/k7f3qa");
  expect(outbox).toBe("/h/.tenbox/k7f3qa/outbox");
  expect(outboxEventFile(outbox, "e1")).toBe("/h/.tenbox/k7f3qa/outbox/e1.json");
  expect([isOutboxEventFile("e1.json"), isOutboxEventFile("e1.json.tmp")]).toEqual([true, false]);
});

test("the event log of a task holds one file per event in the task dir", () => {
  const eventLog = eventLogDir("/wt/app/T-1/.tenbox");
  expect(eventLog).toBe("/wt/app/T-1/.tenbox/events");
  expect(eventLogFile(eventLog, "e1")).toBe("/wt/app/T-1/.tenbox/events/e1.json");
});

test("an event log file of a known type is read with its fields", () => {
  const finished = { ...stamp, type: "check.finished", ...task, sha, tier: "fast", ok: true };
  const text = JSON.stringify({ ...finished, summary: "all 1 check(s) pass" });
  expect(readLoggedEvent(text)).toEqual({ ...finished, summary: "all 1 check(s) pass" });
});

test("an event log file of a known type with a wrong field is undefined", () => {
  const finished = { ...stamp, type: "check.finished", ...task, sha, tier: "slow", ok: true };
  expect(readLoggedEvent(JSON.stringify({ ...finished, summary: "s" }))).toBeUndefined();
  expect(readLoggedEvent(JSON.stringify({ ...stamp, type: "task.closed" }))).toBeUndefined();
});

test("an event log file of an unknown type is kept as it is", () => {
  const recorded = { ...stamp, type: "intent.written", goal: "g", extra: [1] };
  expect(readLoggedEvent(JSON.stringify(recorded))).toEqual(recorded);
  expect(readLoggedEvent("{not json")).toBeUndefined();
});
