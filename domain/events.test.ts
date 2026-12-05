import { expect, test } from "bun:test";
import {
  checkFinished,
  decisionMade,
  eventLogDir,
  eventLogFile,
  foldEvents,
  intentWritten,
  isEventFile,
  joinEvents,
  type LoggedEvent,
  loggedEventOf,
  noteAdded,
  outboxDir,
  outboxEventFile,
  proofRecorded,
  readLoggedEvent,
  readOutboxEvent,
  type TenportEventBody,
  taskStarted,
  tryWritten,
  unprovedBehaviours,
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
  expect([isEventFile("e1.json"), isEventFile("e1.json.tmp")]).toEqual([true, false]);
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
  const recorded = { ...stamp, type: "review.finished", items: [], extra: [1] };
  expect(readLoggedEvent(JSON.stringify(recorded))).toEqual(recorded);
  expect(readLoggedEvent("{not json")).toBeUndefined();
});

test("an intent.written file is read with its goal, behaviours and new files", () => {
  const written = { ...stamp, type: "intent.written", ...task, goal: "g" };
  const text = JSON.stringify({ ...written, behaviours: ["b"], new_files: ["a.ts"] });
  expect(readLoggedEvent(text)).toEqual({ ...written, behaviours: ["b"], new_files: ["a.ts"] });
  expect(readLoggedEvent(JSON.stringify({ ...written, behaviours: "b" }))).toBeUndefined();
});

test("a gate.passed file is read with its sha", () => {
  const passed = { ...stamp, type: "gate.passed", ...task, sha };
  expect(readLoggedEvent(JSON.stringify(passed))).toEqual(passed);
  expect(readLoggedEvent(JSON.stringify({ ...passed, sha: null }))).toBeUndefined();
});

test("an event from Tenport loses its position and keeps its fields", () => {
  const stored = { ...stamp, type: "note.added", ...task, text: "t", position: 3 };
  expect(loggedEventOf(stored)).toEqual({ ...stamp, type: "note.added", ...task, text: "t" });
  expect(loggedEventOf({ ...stamp, type: "note.added", position: 1 })).toBeUndefined();
});

let clock = 0;

function logged(body: TenportEventBody): LoggedEvent {
  clock += 1;
  const id = `019a0000-0000-7000-8000-${String(clock).padStart(12, "0")}`;
  return { id, at: `2026-12-05T10:00:${String(clock).padStart(2, "0")}.000Z`, ...body };
}

const intent = intentWritten({ ...task, goal: "g", behaviours: ["b1", "b2"], new_files: ["a.ts"] });
const proof = { behaviour: "b1", file: "a.test.ts", test: "t1", failure: "f1" };

test("joining keeps one event per id, in the order of their time", () => {
  const first = logged(noteAdded({ ...task, text: "first" }));
  const second = logged(noteAdded({ ...task, text: "second" }));
  const fromTenport = {
    ...stamp,
    id: "019a-pr",
    at: "2026-12-05T09:00:00.000Z",
    type: "pr.opened",
  };
  const joined = joinEvents([second, first], [first, fromTenport]);
  expect(joined.map((event) => event.id)).toEqual(["019a-pr", first.id, second.id]);
});

test("the fold of no events is empty", () => {
  expect(foldEvents([])).toEqual({
    intent: null,
    decisions: [],
    proofs: [],
    lastCheck: null,
    lastNote: null,
    tryRecord: null,
    gates: [],
  });
});

test("the fold keeps the last intent, every decision and proof, the last check and note, Try, and the sha of every gate", () => {
  const events = [
    logged(intentWritten({ ...task, goal: "old", behaviours: [], new_files: [] })),
    logged(intent),
    logged(decisionMade({ ...task, text: "d1" })),
    logged(proofRecorded({ ...task, ...proof })),
    logged(decisionMade({ ...task, text: "d2" })),
    logged(checkFinished({ ...task, sha, tier: "fast", ok: false, summary: "red" })),
    logged(checkFinished({ ...task, sha, tier: "fast", ok: true, summary: "green" })),
    logged(noteAdded({ ...task, text: "n1" })),
    logged(noteAdded({ ...task, text: "n2" })),
    logged(tryWritten({ ...task, none: true, reason: "a CLI" })),
    { ...stamp, type: "review.finished", items: [] },
    { ...stamp, id: "019a-gate-1", type: "gate.passed", ...task, sha: "a1" },
    { ...stamp, id: "019a-gate-2", type: "gate.passed", ...task, sha },
  ];
  expect(foldEvents(events)).toEqual({
    intent: { goal: "g", behaviours: ["b1", "b2"], new_files: ["a.ts"] },
    decisions: ["d1", "d2"],
    proofs: [proof],
    lastCheck: { sha, tier: "fast", ok: true, summary: "green" },
    lastNote: "n2",
    tryRecord: { none: true, reason: "a CLI" },
    gates: ["a1", sha],
  });
});

test("a behaviour of the intent without a proof is unproved", () => {
  const state = foldEvents([logged(intent), logged(proofRecorded({ ...task, ...proof }))]);
  expect(unprovedBehaviours(state)).toEqual(["b2"]);
  expect(unprovedBehaviours(foldEvents([]))).toEqual([]);
});
