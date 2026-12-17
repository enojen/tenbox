import { expect, test } from "bun:test";
import {
  FoldedTaskSchema,
  GateRefusalSchema,
  isNextStep,
  loggedEventOf,
  PassedGateSchema,
  reviewFinished,
  reviewItemLine,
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
  message: "two bugs",
};
const pullRequest = { ...stamp, id: "019a-pr", type: "pr.opened", ...task, number: 7 };

test("a review.finished and a pr.opened from Tenport are read as known events", () => {
  const read = (event: object) => loggedEventOf({ ...event, position: 1 });
  expect(read(review)).toEqual(review);
  expect(read(pullRequest)).toEqual(pullRequest);
  expect(read({ ...review, message: undefined })).toBeUndefined();
  expect(read({ ...review, sha })).toEqual({ ...review, sha });
});

const item = { file: "a.ts", lines: "3-4", reason: "returns the old slot" };

test("a review.finished sends the message of the reviewer as it is", () => {
  const message = 'Two parts.\n```json\n{"items":[]}\n```';
  expect(reviewFinished({ ...task, message, sha, agent: "a1" })).toEqual({
    type: "review.finished",
    ...task,
    message,
    sha,
    agent: "a1",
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

const TRY_FIELDS = [
  "try_record",
  "try_runs",
  "try_runs_since_gate",
  "scenario_reports_since_gate",
  "try_record_times_since_gate",
  "recorded_scenarios_since_gate",
  "runtime_failures",
];

const answerOf = () => ({
  step: "worker",
  sha: null,
  gaps: ["intent"],
  unproved: [],
  card: null,
  failed_full_check: null,
  try_failure: null,
  state: {
    intent: null,
    decisions: [],
    last_check: null,
    last_note: null,
    try_record: null,
    try_runs: [],
    try_runs_since_gate: [],
    scenario_reports_since_gate: [],
    try_record_times_since_gate: [],
    recorded_scenarios_since_gate: [],
    runtime_failures: [],
    reviews: [],
    gates: [],
    cards: [],
    running_sessions: [],
    runs_on: "local",
  },
});

test("a step that Tenbox does not know is read", () => {
  const folded = FoldedTaskSchema.parse({ ...answerOf(), step: "merge" });

  expect(folded.step).toBe("merge");
  expect(isNextStep("merge")).toBe(false);
  expect(isNextStep("pr-worker")).toBe(true);
});

test("a gate gap that Tenbox does not know is read in gaps, warnings and missing", () => {
  const gaps = ["intent", "license"];

  expect(FoldedTaskSchema.parse({ ...answerOf(), gaps }).gaps).toEqual(gaps);
  expect(PassedGateSchema.parse({ ...answerOf(), warnings: gaps }).warnings).toEqual(gaps);
  expect(
    GateRefusalSchema.parse({ detail: "d", code: "gate-refused", missing: gaps }).missing,
  ).toEqual(gaps);
});

test("a task state without the Try fields and a folded task without try_failure is read", () => {
  const answer = answerOf();
  const { try_failure: _failure, ...withoutFailure } = answer;
  const state = Object.fromEntries(
    Object.entries(answer.state).filter(([key]) => !TRY_FIELDS.includes(key)),
  );

  const folded = FoldedTaskSchema.parse({ ...withoutFailure, state });

  expect(folded.try_failure).toBeNull();
  expect(folded.state).toMatchObject({
    try_record: null,
    try_runs: [],
    try_runs_since_gate: [],
    scenario_reports_since_gate: [],
    try_record_times_since_gate: [],
    recorded_scenarios_since_gate: [],
    runtime_failures: [],
  });
});

test("a wrong type in the Try fields is still refused", () => {
  const answer = answerOf();

  expect(() =>
    FoldedTaskSchema.parse({ ...answer, state: { ...answer.state, try_runs: "no" } }),
  ).toThrow();
});
