import { expect, test } from "bun:test";
import {
  loggedEventOf,
  reviewItemLine,
  reviewOfMessage,
  runtimeFailed,
  sessionStopped,
  taskStarted,
  tryFinished,
  tryWritten,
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

test("an event of a known type is read with its fields", () => {
  const finished = { ...stamp, type: "check.finished", ...task, sha, tier: "fast", ok: true };
  const stored = { ...finished, summary: "all 1 check(s) pass", position: 1 };
  expect(loggedEventOf(stored)).toEqual({ ...finished, summary: "all 1 check(s) pass" });
});

test("an event of a known type with a wrong field is undefined", () => {
  const finished = { ...stamp, type: "check.finished", ...task, sha, tier: "slow", ok: true };
  expect(loggedEventOf({ ...finished, summary: "s", position: 1 })).toBeUndefined();
  expect(loggedEventOf({ ...stamp, type: "task.closed", position: 1 })).toBeUndefined();
});

test("an event of an unknown type is kept as it is", () => {
  const recorded = { ...stamp, type: "task.paused", items: [], extra: [1] };
  expect(loggedEventOf({ ...recorded, position: 1 })).toEqual(recorded);
});

test("an intent.written is read with its goal, behaviours and new files", () => {
  const written = { ...stamp, type: "intent.written", ...task, goal: "g" };
  const stored = { ...written, behaviours: ["b"], new_files: ["a.ts"], position: 1 };
  expect(loggedEventOf(stored)).toEqual({ ...written, behaviours: ["b"], new_files: ["a.ts"] });
  expect(loggedEventOf({ ...written, behaviours: "b", position: 1 })).toBeUndefined();
});

test("a gate.passed is read with its sha", () => {
  const passed = { ...stamp, type: "gate.passed", ...task, sha };
  expect(loggedEventOf({ ...passed, position: 1 })).toEqual(passed);
  expect(loggedEventOf({ ...passed, sha: null, position: 1 })).toBeUndefined();
});

test("an event from Tenport loses its position and keeps its fields", () => {
  const stored = { ...stamp, type: "note.added", ...task, text: "t", position: 3 };
  expect(loggedEventOf(stored)).toEqual({ ...stamp, type: "note.added", ...task, text: "t" });
  expect(loggedEventOf({ ...stamp, type: "note.added", position: 1 })).toBeUndefined();
});

const review = {
  ...stamp,
  id: "019a-review",
  type: "review.finished",
  ...task,
  items: [],
  new_words: [],
  findings: [],
};
const pullRequest = { ...stamp, id: "019a-pr", type: "pr.opened", ...task, number: 7 };

test("a review.finished and a pr.opened from Tenport are read as known events", () => {
  const read = (event: object) => loggedEventOf({ ...event, position: 1 });
  expect(read({ ...review, text: "two bugs" })).toEqual({
    ...review,
    text: "two bugs",
  });
  expect(read(pullRequest)).toEqual(pullRequest);
  expect(read({ ...review, items: undefined })).toBeUndefined();
  expect(read({ ...review, items: [{ file: "a.ts" }] })).toBeUndefined();
  expect(read({ ...review, sha })).toEqual({ ...review, sha });
});

const item = { file: "a.ts", lines: "3-4", reason: "returns the old slot" };
const word = { word: "slot", meaning: "a free time of a room" };
const finding = { title: "t", why: "w", what: "x", done: "d" };

test("the review of the reviewer's message is its last JSON block", () => {
  const block = JSON.stringify({ items: [item], new_words: [word], findings: [finding] });
  const message = `Two parts.\n\`\`\`json\n{"items":[]}\n\`\`\`\nThen:\n\`\`\`json\n${block}\n\`\`\``;
  expect(reviewOfMessage(message)).toEqual({
    items: [item],
    new_words: [word],
    findings: [finding],
  });
});

test("a message without a JSON block of the review shape is kept as the text of an empty review", () => {
  const broken = '```json\n{"items":[{"file":"a.ts"}],"new_words":[],"findings":[]}\n```';
  for (const message of ["Looks fine.", broken, "```json\nnot json\n```"])
    expect(reviewOfMessage(message)).toEqual({
      items: [],
      new_words: [],
      findings: [],
      text: message,
    });
});

test("a review item names its file, its lines when known, and the reason", () => {
  expect(reviewItemLine(item)).toBe("a.ts:3-4: returns the old slot");
  expect(reviewItemLine({ file: "a.ts", reason: "r" })).toBe("a.ts: r");
});

test("a review.finished with an agent is read with it", () => {
  const event = { ...review, agent: "a1" };
  expect(loggedEventOf({ ...event, position: 1 })).toEqual(event);
});

test("a session.stopped carries the session and the reason", () => {
  expect(sessionStopped({ ...task, session: "s-1", reason: "other" })).toEqual({
    type: "session.stopped",
    ...task,
    session: "s-1",
    reason: "other",
  });
});

test("a session.stopped from Tenport is read with its session and reason", () => {
  const stopped = { ...stamp, type: "session.stopped", ...task, session: "s-1", reason: "other" };
  expect(loggedEventOf({ ...stopped, position: 1 })).toEqual(stopped);
});

test("a try.written with scenarios and a try.finished from Tenport are read with their fields", () => {
  const written = { ...stamp, ...tryWritten({ ...task, scenarios: ["s"] }) };
  const finishedRun = {
    ...stamp,
    id: "019a-try",
    ...tryFinished({ ...task, sha, ok: true, errors: [] }),
  };
  expect(loggedEventOf({ ...written, position: 1 })).toEqual(written);
  expect(loggedEventOf({ ...finishedRun, position: 1 })).toEqual(finishedRun);
});

test("a runtime.failed from Tenport is read with its sha and reason", () => {
  const failed = { ...stamp, ...runtimeFailed({ ...task, sha, reason: "r" }) };
  expect(loggedEventOf({ ...failed, position: 1 })).toEqual(failed);
});

test("taskStarted leaves runs_on out for a local task", () => {
  const body = taskStarted({
    project: projectId("k7f3qa"),
    task: taskId("T-1"),
    branch: "b",
    base: "m",
  });

  expect(body).not.toHaveProperty("runs_on");
});

test("taskStarted leaves title and url out when they are empty or missing", () => {
  const started = { project: projectId("k7f3qa"), task: taskId("T-1"), branch: "b", base: "main" };
  expect(taskStarted({ ...started, title: "" })).not.toHaveProperty("title");
  expect(taskStarted({ ...started, title: "" })).not.toHaveProperty("url");
  expect(taskStarted({ ...started, title: "T", url: "u" })).toMatchObject({ title: "T", url: "u" });
});
