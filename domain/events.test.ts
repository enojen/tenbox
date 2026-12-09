import { expect, test } from "bun:test";
import {
  cardAnswered,
  cardOpened,
  checkFinished,
  decisionMade,
  eventLogDir,
  eventLogFile,
  type FoldedState,
  failedFullCheckAtGate,
  foldEvents,
  gateGaps,
  intentWritten,
  isClusterTask,
  isEventFile,
  isWarningGap,
  joinEvents,
  type LastCheck,
  type LoggedEvent,
  loggedEventOf,
  newWords,
  nextStep,
  noteAdded,
  openCard,
  outboxDir,
  outboxEventFile,
  proofRecorded,
  type Review,
  readLoggedEvent,
  readOutboxEvent,
  reviewFinished,
  reviewItemLine,
  reviewOfMessage,
  runtimeFailed,
  sessionStarted,
  sessionStopped,
  type TenportEventBody,
  taskStarted,
  tryFinished,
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
  const recorded = { ...stamp, type: "task.paused", items: [], extra: [1] };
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
    lastFastCheck: null,
    lastFullCheck: null,
    fullCheckSinceGate: null,
    lastNote: null,
    tryRecord: null,
    tryRuns: [],
    runtimeFailures: [],
    tryRunsSinceGate: [],
    scenarioReportsSinceGate: [],
    tryRecordTimesSinceGate: [],
    recordedScenariosSinceGate: [],
    runtimeFailuresSinceGate: [],
    reviews: [],
    gates: [],
    cards: [],
    runningSessions: [],
    reviewSinceGate: false,
    pullRequestSinceGate: false,
    runsOn: "local",
    base: null,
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
    logged(reviewFinished({ ...task, items: [], new_words: [], findings: [] })),
    { ...stamp, id: "019a-gate-1", type: "gate.passed", ...task, sha: "a1" },
    { ...stamp, id: "019a-gate-2", type: "gate.passed", ...task, sha },
  ];
  expect(foldEvents(events)).toEqual({
    intent: { goal: "g", behaviours: ["b1", "b2"], new_files: ["a.ts"] },
    decisions: ["d1", "d2"],
    proofs: [proof],
    lastCheck: { sha, tier: "fast", ok: true, summary: "green" },
    lastFastCheck: { sha, tier: "fast", ok: true, summary: "green" },
    lastFullCheck: null,
    fullCheckSinceGate: null,
    lastNote: "n2",
    tryRecord: { none: true, reason: "a CLI" },
    tryRuns: [],
    runtimeFailures: [],
    tryRunsSinceGate: [],
    scenarioReportsSinceGate: [],
    tryRecordTimesSinceGate: [],
    recordedScenariosSinceGate: [],
    runtimeFailuresSinceGate: [],
    reviews: [{ items: [], new_words: [], findings: [] }],
    gates: ["a1", sha],
    cards: [],
    runningSessions: [],
    reviewSinceGate: false,
    pullRequestSinceGate: false,
    runsOn: "local",
    base: null,
  });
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
const gate = { ...stamp, id: "019a-gate", type: "gate.passed", ...task, sha };
const pullRequest = { ...stamp, id: "019a-pr", type: "pr.opened", ...task, number: 7 };

test("a review.finished and a pr.opened count since the last gate.passed only", () => {
  const reviewed = foldEvents([review]);
  const gated = foldEvents([review, gate]);
  const opened = foldEvents([review, gate, pullRequest]);
  expect([reviewed.reviewSinceGate, reviewed.pullRequestSinceGate]).toEqual([true, false]);
  expect([gated.reviewSinceGate, gated.pullRequestSinceGate]).toEqual([false, false]);
  expect([opened.reviewSinceGate, opened.pullRequestSinceGate]).toEqual([false, true]);
});

test("a review.finished and a pr.opened from Tenport are read as known events", () => {
  const text = (event: object) => JSON.stringify(event);
  expect(readLoggedEvent(text({ ...review, text: "two bugs" }))).toEqual({
    ...review,
    text: "two bugs",
  });
  expect(readLoggedEvent(text(pullRequest))).toEqual(pullRequest);
  expect(readLoggedEvent(text({ ...review, items: undefined }))).toBeUndefined();
  expect(readLoggedEvent(text({ ...review, items: [{ file: "a.ts" }] }))).toBeUndefined();
  expect(readLoggedEvent(text({ ...review, sha }))).toEqual({ ...review, sha });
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

test("the fold keeps every review, and the new words of all reviews once per word", () => {
  const meaning = "a booked time";
  const first = reviewFinished({ ...task, items: [item], new_words: [word], findings: [] });
  const later = [
    { word: "slot", meaning },
    { word: "room", meaning: "r" },
  ];
  const second = reviewFinished({
    ...task,
    items: [],
    new_words: later,
    findings: [finding],
    text: "t",
    sha,
  });
  const state = foldEvents([logged(first), logged(second)]);
  expect(state.reviews).toEqual([
    { items: [item], new_words: [word], findings: [] },
    { items: [], new_words: later, findings: [finding], text: "t", sha },
  ]);
  expect(newWords(state)).toEqual([
    { word: "slot", meaning },
    { word: "room", meaning: "r" },
  ]);
});

test("a review item names its file, its lines when known, and the reason", () => {
  expect(reviewItemLine(item)).toBe("a.ts:3-4: returns the old slot");
  expect(reviewItemLine({ file: "a.ts", reason: "r" })).toBe("a.ts: r");
});

const readyEvents = [
  logged(intent),
  logged(proofRecorded({ ...task, ...proof })),
  logged(proofRecorded({ ...task, ...proof, behaviour: "b2" })),
  logged(checkFinished({ ...task, sha, tier: "fast", ok: true, summary: "green" })),
  review,
  logged(tryWritten({ ...task, none: true, reason: "a CLI" })),
  logged(noteAdded({ ...task, text: "n" })),
];
const ready = foldEvents(readyEvents);

test("the gate has no gap when every record is there, the worktree is clean and the fast check is green at HEAD", () => {
  expect(gateGaps({ state: ready, head: sha, clean: true })).toEqual([]);
});

test("the gaps of the gate come in the order of the work, and intent and note are warnings", () => {
  const empty = foldEvents([]);
  const gaps = gateGaps({ state: empty, head: sha, clean: false });
  expect(gaps).toEqual(["intent", "clean-worktree", "fast-check", "review", "try", "note"]);
  expect(gaps.filter(isWarningGap)).toEqual(["intent", "note"]);
  const unproved = foldEvents([logged(intent)]);
  expect(gateGaps({ state: unproved, head: sha, clean: true })).toContain("proof");
});

test("a last fast check that is red, of another sha or missing is the fast-check gap", () => {
  const withFastCheck = (lastFastCheck: LastCheck | null): FoldedState => ({
    ...ready,
    lastFastCheck,
  });
  const red = withFastCheck({ sha, tier: "fast", ok: false, summary: "red" });
  const old = withFastCheck({ sha: "old", tier: "fast", ok: true, summary: "green" });
  const none = withFastCheck(null);
  for (const state of [red, old, none])
    expect(gateGaps({ state, head: sha, clean: true })).toEqual(["fast-check"]);
});

test("a full check after a green fast check at HEAD is the last check, and the fast check still counts", () => {
  const full = checkFinished({ ...task, sha, tier: "full", ok: false, summary: "e2e: failed" });
  const state = foldEvents([...readyEvents, logged(full)]);
  expect(state.lastCheck).toMatchObject({ tier: "full", ok: false });
  expect(state.lastFastCheck).toMatchObject({ tier: "fast", ok: true, sha });
  expect(gateGaps({ state, head: sha, clean: true })).toEqual([]);
});

test("a gate.passed takes the review away: the next gate needs a new review.finished", () => {
  const gated = foldEvents([...readyEvents, gate]);
  expect(gateGaps({ state: gated, head: "new-commit", clean: true })).toEqual([
    "fast-check",
    "review",
  ]);
});

test("after a gate.passed a review of the same HEAD still counts: no change, no new review", () => {
  const reviewed = { ...review, sha };
  const gated = foldEvents([...readyEvents.filter((e) => e !== review), reviewed, gate]);
  expect(gateGaps({ state: gated, head: sha, clean: true })).toEqual([]);
  expect(gateGaps({ state: gated, head: "new-commit", clean: true })).toEqual([
    "fast-check",
    "review",
  ]);
});

test("after a gate.passed a review with no sha does not count", () => {
  const gated = foldEvents([...readyEvents, gate]);
  expect(gateGaps({ state: gated, head: sha, clean: true })).toEqual(["review"]);
});

const stepOf = (events: LoggedEvent[], hasFullChecks = true) =>
  nextStep({ state: foldEvents(events), hasFullChecks });

const fullCheck = (ok: boolean, at = sha) =>
  logged(checkFinished({ ...task, sha: at, tier: "full", ok, summary: "s" }));

test("the next step is the worker before a gate, check after it, then pr-worker or none", () => {
  const green = fullCheck(true);
  expect(stepOf([])).toBe("worker");
  expect(stepOf([review])).toBe("worker");
  expect(stepOf([gate])).toBe("check");
  expect(stepOf([gate, fullCheck(true, "other")])).toBe("check");
  expect(stepOf([gate, green])).toBe("pr-worker");
  expect(stepOf([green, gate])).toBe("pr-worker");
  expect(stepOf([gate, fullCheck(false)])).toBe("worker");
  expect(stepOf([gate, green, pullRequest])).toBe("none");
  expect(stepOf([gate, green, pullRequest, { ...gate, id: "019a-gate-2", sha: "other" }])).toBe(
    "check",
  );
});

const gateAgain = { ...gate, id: "019a-gate-again" };

test("a gate at the same sha after a red full check gives check, then the step after a green one", () => {
  const red = fullCheck(false);
  expect(stepOf([gate, red])).toBe("worker");
  expect(stepOf([gate, red, gateAgain])).toBe("check");
  expect(stepOf([gate, red, gateAgain, fullCheck(true)])).toBe("pr-worker");
  expect(stepOf([gate, red, gateAgain, fullCheck(false)])).toBe("worker");
  expect(stepOf([gate, red, gateAgain, fullCheck(true), pullRequest])).toBe("none");
});

test("a green full check before the gate still skips check, a red one before the gate does not", () => {
  expect(stepOf([fullCheck(true), gate])).toBe("pr-worker");
  expect(stepOf([fullCheck(false), gate])).toBe("check");
});

test("a red full check counts for the failed full check text only after the last gate", () => {
  const input = (events: LoggedEvent[]) => ({
    state: foldEvents(events),
    head: sha,
    clean: true,
  });
  expect(failedFullCheckAtGate(input([gate, fullCheck(false)]))).toMatchObject({ ok: false });
  expect(failedFullCheckAtGate(input([gate, fullCheck(false), gateAgain]))).toBeNull();
});

const cardOpenedEvent: LoggedEvent = {
  ...stamp,
  id: "019a-card-1",
  ...cardOpened({ ...task, question: "q?", options: ["a", "b"] }),
};
const cardAnsweredEvent: LoggedEvent = {
  ...stamp,
  id: "019a-card-2",
  ...cardAnswered({ ...task, card: "019a-card-1", answer: "a" }),
};

test("without a full check in the manifest a gate leads to pr-worker, not check", () => {
  expect(stepOf([gate], false)).toBe("pr-worker");
  expect(stepOf([gate], true)).toBe("check");
  expect(stepOf([], false)).toBe("worker");
  expect(stepOf([gate, pullRequest], false)).toBe("none");
});

test("the next step is none while a decision card is open, and the worker again after its answer", () => {
  expect(stepOf([cardOpenedEvent])).toBe("none");
  expect(stepOf([cardOpenedEvent, cardAnsweredEvent])).toBe("worker");
  expect(stepOf([gate, cardOpenedEvent])).toBe("none");
  expect(stepOf([gate, cardOpenedEvent, cardAnsweredEvent])).toBe("check");
});

test("the open card is the last card.opened without a card.answered", () => {
  expect(openCard(foldEvents([]))).toBeNull();
  expect(openCard(foldEvents([cardOpenedEvent]))).toEqual({
    card: "019a-card-1",
    question: "q?",
    options: ["a", "b"],
  });
  expect(openCard(foldEvents([cardOpenedEvent, cardAnsweredEvent]))).toBeNull();
});

test("a card.answered is kept as the answer of its card", () => {
  const state = foldEvents([cardOpenedEvent, cardAnsweredEvent]);
  expect(state.cards).toEqual([
    { card: "019a-card-1", question: "q?", options: ["a", "b"], answer: "a" },
  ]);
});

test("a behaviour of the intent without a proof is unproved", () => {
  const state = foldEvents([logged(intent), logged(proofRecorded({ ...task, ...proof }))]);
  expect(unprovedBehaviours(state)).toEqual(["b2"]);
  expect(unprovedBehaviours(foldEvents([]))).toEqual([]);
});

type AgentReport = Pick<Review, "items" | "text">;

const agentReview = (agent: string, review: AgentReport) =>
  logged(reviewFinished({ ...task, new_words: [], findings: [], agent, ...review }));

test("the fold keeps one review per agent: the last with a JSON report, else the last", () => {
  const report = agentReview("a1", { items: [item] });
  const empty = agentReview("a1", { items: [], text: "" });
  const later = agentReview("a1", { items: [] });
  const textOnly = agentReview("a2", { items: [], text: "first" });
  const textLater = agentReview("a2", { items: [], text: "second" });
  const state = foldEvents([report, empty, textOnly, textLater]);
  expect(state.reviews).toEqual([
    { items: [item], new_words: [], findings: [], agent: "a1" },
    { items: [], new_words: [], findings: [], text: "second", agent: "a2" },
  ]);
  expect(foldEvents([report, later]).reviews).toEqual([
    { items: [], new_words: [], findings: [], agent: "a1" },
  ]);
});

test("reviews without an agent each count, as before", () => {
  const state = foldEvents([review, { ...review, id: "019a-review-2" }]);
  expect(state.reviews).toHaveLength(2);
});

test("a review.finished file with an agent is read with it", () => {
  const event = { ...review, agent: "a1" };
  expect(readLoggedEvent(JSON.stringify(event))).toEqual(event);
});

test("a session.stopped carries the session and the reason", () => {
  expect(sessionStopped({ ...task, session: "s-1", reason: "other" })).toEqual({
    type: "session.stopped",
    ...task,
    session: "s-1",
    reason: "other",
  });
});

test("the fold keeps the sessions that started and did not stop", () => {
  const started = (session: string) =>
    logged(sessionStarted({ ...task, session, source: "startup" }));
  const stopped = (session: string) =>
    logged(sessionStopped({ ...task, session, reason: "other" }));
  const events = [started("s-1"), started("s-2"), started("s-1"), stopped("s-1"), started("s-3")];
  expect(foldEvents(events).runningSessions).toEqual(["s-2", "s-3"]);
});

test("a session.stopped is read from the event log", () => {
  const stopped = { ...stamp, type: "session.stopped", ...task, session: "s-1", reason: "other" };
  expect(readLoggedEvent(JSON.stringify(stopped))).toEqual(stopped);
});

const scenarioRecord = (scenarios: string[]) => logged(tryWritten({ ...task, scenarios }));

const tryRun = (at: string, ok: boolean, errors: string[] = []) =>
  logged(tryFinished({ ...task, sha: at, ok, errors }));

test("the fold keeps the scenarios of the last try.written and the Try runs per sha", () => {
  const state = foldEvents([
    logged(tryWritten({ ...task, none: true, reason: "r" })),
    scenarioRecord(["list the items", "add an item"]),
    tryRun("a1", false, ["POST /items gives 500"]),
    tryRun("b2", true),
  ]);
  expect(state.tryRecord).toEqual({ scenarios: ["list the items", "add an item"] });
  expect(state.tryRuns).toEqual([
    { sha: "a1", ok: false, errors: ["POST /items gives 500"], warnings: [] },
    { sha: "b2", ok: true, errors: [], warnings: [] },
  ]);
});

test("a try.written with scenarios and a try.finished are read from the event log", () => {
  const written = { ...stamp, ...tryWritten({ ...task, scenarios: ["s"] }) };
  const finishedRun = {
    ...stamp,
    id: "019a-try",
    ...tryFinished({ ...task, sha, ok: true, errors: [] }),
  };
  expect(readLoggedEvent(JSON.stringify(written))).toEqual(written);
  expect(readLoggedEvent(JSON.stringify(finishedRun))).toEqual(finishedRun);
});

test("the next step is try after a green full check with scenarios, until a Try run of this sha or two runs", () => {
  const green = fullCheck(true);
  const scenarios = scenarioRecord(["s"]);
  expect(stepOf([gate, green, scenarios])).toBe("try");
  expect(stepOf([scenarios, gate, green])).toBe("try");
  expect(stepOf([gate, green, scenarios], false)).toBe("pr-worker");
  expect(stepOf([gate, green, logged(tryWritten({ ...task, none: true, reason: "r" }))])).toBe(
    "pr-worker",
  );
  expect(stepOf([gate, fullCheck(false), scenarios])).toBe("worker");
  expect(stepOf([gate, scenarios])).toBe("check");
  expect(stepOf([gate, green, scenarios, tryRun(sha, true)])).toBe("pr-worker");
});

test("the next step is worker after a first red Try run at the gate sha", () => {
  const first = [gate, fullCheck(true), scenarioRecord(["s"]), tryRun(sha, false, ["e"])];
  expect(stepOf(first)).toBe("worker");
  expect(stepOf([...first, pullRequest])).toBe("none");
});

test("the next step is pr-worker after a second red Try run and after a green one", () => {
  const other = { ...gate, id: "019a-gate-2", sha: "other" };
  const scenarios = scenarioRecord(["s"]);
  const secondRun = [
    ...[gate, fullCheck(true), scenarios, tryRun(sha, false, ["e1"])],
    ...[other, fullCheck(true, "other"), tryRun("other", false, ["e2"])],
  ];
  expect(stepOf(secondRun)).toBe("pr-worker");
  expect(stepOf([gate, fullCheck(true), scenarios, tryRun(sha, true)])).toBe("pr-worker");
});

test("a second gate gets a second Try run, and a third never starts", () => {
  const other = { ...gate, id: "019a-gate-2", sha: "other" };
  const scenarios = scenarioRecord(["s"]);
  const first = [gate, fullCheck(true), scenarios, tryRun(sha, false, ["e"])];
  const second = [...first, other, fullCheck(true, "other")];
  expect(stepOf(second)).toBe("try");
  expect(stepOf([...second, tryRun("other", false, ["e"])])).toBe("pr-worker");
  const third = { ...gate, id: "019a-gate-3", sha: "third" };
  const secondRun = [...second, tryRun("other", false, ["e"]), third, fullCheck(true, "third")];
  expect(stepOf(secondRun)).toBe("pr-worker");
});

const runtimeFailure = (at: string, reason = "docker is not running") =>
  logged(runtimeFailed({ ...task, sha: at, reason }));

test("the fold keeps each runtime.failed with its sha and reason, and it is no Try run", () => {
  const state = foldEvents([runtimeFailure("a1", "r1"), runtimeFailure("b2", "r2")]);
  expect(state.runtimeFailures).toEqual([
    { sha: "a1", reason: "r1" },
    { sha: "b2", reason: "r2" },
  ]);
  expect(state.tryRuns).toEqual([]);
});

test("a runtime.failed is read from the event log", () => {
  const failed = { ...stamp, ...runtimeFailed({ ...task, sha, reason: "r" }) };
  expect(readLoggedEvent(JSON.stringify(failed))).toEqual(failed);
});

test("the next step is worker after a runtime.failed at the gate sha, and try after a new gate", () => {
  const other = { ...gate, id: "019a-gate-2", sha: "other" };
  const failed = [gate, fullCheck(true), scenarioRecord(["s"]), runtimeFailure(sha)];
  expect(stepOf(failed)).toBe("worker");
  expect(stepOf([...failed, other, fullCheck(true, "other")])).toBe("try");
  expect(stepOf([...failed, runtimeFailure("another")])).toBe("worker");
});

test("a gate at the same sha after a red Try run gives a second Try, and a second red run gives pr-worker", () => {
  const again = { ...gate, id: "019a-gate-again" };
  const first = [gate, fullCheck(true), scenarioRecord(["s"]), tryRun(sha, false, ["e1"])];
  expect(stepOf(first)).toBe("worker");
  expect(stepOf([...first, again])).toBe("try");
  expect(stepOf([...first, again, tryRun(sha, false, ["e2"])])).toBe("pr-worker");
  expect(stepOf([...first, again, tryRun(sha, true)])).toBe("pr-worker");
});

test("a gate at the same sha after a runtime.failed gives try", () => {
  const again = { ...gate, id: "019a-gate-again" };
  const failed = [gate, fullCheck(true), scenarioRecord(["s"]), runtimeFailure(sha)];
  expect(stepOf(failed)).toBe("worker");
  expect(stepOf([...failed, again])).toBe("try");
});

function loggedOf(event: Record<string, unknown>): LoggedEvent[] {
  const read = readLoggedEvent(JSON.stringify(event));
  return read === undefined ? [] : [read];
}

test("the fold says a task runs on the cluster only when task.started says runs_on cluster", () => {
  const stamp = { id: "e1", at: "2026-12-07T10:00:00Z", project: "k7f3qa", task: "T-1" };
  const started = { ...stamp, type: "task.started", branch: "feat/T-1", base: "main" };

  const local = foldEvents(loggedOf(started));
  const cluster = foldEvents(loggedOf({ ...started, runs_on: "cluster" }));

  expect(isClusterTask(local)).toBe(false);
  expect(isClusterTask(cluster)).toBe(true);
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

test("the last check keeps the output of a check.finished", () => {
  const full = checkFinished({
    ...task,
    sha,
    tier: "full",
    ok: false,
    summary: "e2e: failed",
    output: "check e2e: exit 3\nboom",
  });
  const state = foldEvents([...readyEvents, logged(full)]);
  expect(state.lastCheck).toMatchObject({ output: "check e2e: exit 3\nboom" });
  expect(state.lastFastCheck).not.toHaveProperty("output");
});
