import { expect, test } from "bun:test";
import type { FoldedState, LastCheck } from "./events.ts";
import { taskId } from "./ids.ts";
import { mergeManifest } from "./manifests.ts";
import {
  PLUGIN_AGENT,
  readSessionStartInput,
  readSubagentStopInput,
  sessionName,
  sessionStartContext,
  type TaskTextState,
  tryPrompt,
  trySessionName,
} from "./sessions.ts";

test("sessionName fills the default template and a custom one", () => {
  const custom = mergeManifest([
    { file: "tenbox.yaml", value: { names: { session: "{id}" } } },
  ]).names;
  expect(sessionName(mergeManifest([]).names, taskId("TEN-1"))).toBe("tenbox-TEN-1");
  expect(sessionName(custom, taskId("TEN-1"))).toBe("TEN-1");
});

const id = taskId("TEN-1");
const empty: FoldedState = {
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
};
const head = "abc";
const taskText = { title: "Cancel a booking", description: "A cancelled booking frees its slot." };
const context = (state: FoldedState, clean = true) =>
  sessionStartContext({ task: id, state, head, clean, taskText, hasFullChecks: true });
const intent = { goal: "Cancel a booking", behaviours: ["frees the slot"], new_files: ["a.ts"] };
const proof = { behaviour: "frees the slot", file: "a.test.ts", test: "t", failure: "f" };

test("the hook input needs session_id, source and cwd", () => {
  const input = { session_id: "s1", source: "startup", cwd: "/wt/demo/TEN-1", model: "m" };
  expect(readSessionStartInput(JSON.stringify(input))).toEqual(input);
  expect(() => readSessionStartInput('{"session_id":"s1"}')).toThrow(
    expect.objectContaining({ code: "usage" }),
  );
  expect(() => readSessionStartInput("{not json")).toThrow(
    expect.objectContaining({ code: "usage" }),
  );
});

test("the subagent-stop input needs cwd; agent_type and last_assistant_message may be missing", () => {
  const input = {
    cwd: "/wt/demo/TEN-1",
    agent_type: "tenbox:reviewer",
    last_assistant_message: "m",
  };
  expect(readSubagentStopInput(JSON.stringify(input))).toEqual(input);
  expect(readSubagentStopInput('{"cwd":"/wt"}')).toEqual({ cwd: "/wt" });
  expect(() => readSubagentStopInput('{"agent_type":"x"}')).toThrow(
    expect.objectContaining({ code: "usage" }),
  );
});

test("the context shows the number of reviews and the open items of the last one", () => {
  const item = { file: "a.ts", lines: "3", reason: "r" };
  const reviews = [
    { items: [{ file: "old.ts", reason: "fixed" }], new_words: [], findings: [] },
    { items: [item], new_words: [], findings: [] },
  ];
  expect(context({ ...empty, reviews })).toContain(
    ["Reviews: 2", "Open items of the last review:", "- a.ts:3: r"].join("\n"),
  );
});

test("the context of a task with no records says so and asks for the intent", () => {
  expect(context(empty)).toBe(
    [
      "Task TEN-1: Cancel a booking",
      "Description:",
      "A cancelled booking frees its slot.",
      "Tenbox task TEN-1: the folded state of its events.",
      "Intent: none",
      "Decisions: none",
      "Last check: none",
      "Last note: none",
      "Try: not written",
      "Reviews: none",
      "Running sessions: none",
      "Next step: write the intent: tenbox record intent TEN-1 --goal G [--behaviour B]... [--new-file P]...",
    ].join("\n"),
  );
});

test("the context shows each record, and the next step follows the first gap", () => {
  const state: FoldedState = {
    ...empty,
    intent,
    decisions: ["d1"],
    lastCheck: { sha: "abc", tier: "fast", ok: false, summary: "unit: failed" },
  };
  expect(context(state)).toBe(
    [
      "Task TEN-1: Cancel a booking",
      "Description:",
      "A cancelled booking frees its slot.",
      "Tenbox task TEN-1: the folded state of its events.",
      "Intent: Cancel a booking",
      "Behaviours:",
      "- frees the slot (no proof yet)",
      "New files:",
      "- a.ts",
      "Decisions:",
      "- d1",
      "Last check: fast at abc, failed: unit: failed",
      "Last note: none",
      "Try: not written",
      "Reviews: none",
      "Running sessions: none",
      'Next step: prove "frees the slot", a red test first: tenbox proof TEN-1 --behaviour B --file F --test T --failure X',
    ].join("\n"),
  );
});

test("the context says when the task has no description, or could not be read", () => {
  const firstLines = (text: TaskTextState) =>
    sessionStartContext({
      task: id,
      state: empty,
      head,
      clean: true,
      taskText: text,
      hasFullChecks: true,
    })
      .split("\n")
      .slice(0, 2);
  expect(firstLines({ title: "Cancel a booking", description: null })).toEqual([
    "Task TEN-1: Cancel a booking",
    "Description: none",
  ]);
  expect(firstLines("failed: no Tenport")).toEqual([
    "Task TEN-1: could not be read from Tenport (failed: no Tenport); go on without it.",
    "Tenbox task TEN-1: the folded state of its events.",
  ]);
});

const lastLine = (state: FoldedState, clean = true) => context(state, clean).split("\n").at(-1);

test("after the proofs the next step follows the gaps of the gate, then the gate itself", () => {
  const proved: FoldedState = { ...empty, intent, proofs: [proof] };
  const green: LastCheck = { sha: head, tier: "fast", ok: true, summary: "all pass" };
  const checked: FoldedState = { ...proved, lastCheck: green, lastFastCheck: green };
  const reviewed: FoldedState = { ...checked, reviewSinceGate: true };
  const tried: FoldedState = { ...reviewed, tryRecord: { none: true, reason: "a CLI" } };
  const noted: FoldedState = { ...tried, lastNote: "done" };
  expect(lastLine(proved, false)).toBe(
    "Next step: commit the changes: the gate needs a clean task worktree",
  );
  expect(lastLine(proved)).toBe(
    "Next step: run the fast checks at HEAD until they pass: tenbox check TEN-1",
  );
  expect(lastLine(checked)).toBe(
    "Next step: review the diff with the reviewer subagent tenbox:reviewer",
  );
  expect(lastLine(reviewed)).toBe(
    "Next step: write Try: tenbox try write TEN-1 --scenario S... | --none --reason R",
  );
  expect(lastLine(tried)).toBe("Next step: write a note: tenbox record note TEN-1 --text T");
  expect(lastLine(noted)).toBe("Next step: pass the gate: tenbox done TEN-1");
  expect(context(noted)).toContain("Try: no Try: a CLI");
  expect(context(noted)).toContain("- frees the slot (proved)");
});

const fullAtHead: LastCheck = { sha: head, tier: "full", ok: true, summary: "green" };

test("after a gate.passed the next step is the check run, then the PR, then none after a pr.opened", () => {
  const gated: FoldedState = { ...empty, gates: [head] };
  expect(lastLine(gated)).toBe(
    `Next step: wait for the full check on a clean clone of ${head}: tenbox next TEN-1 starts it again`,
  );
  const checked = { ...gated, lastFullCheck: fullAtHead, fullCheckSinceGate: fullAtHead };
  expect(lastLine(checked)).toBe("Next step: open the PR: tenbox pr TEN-1");
  expect(lastLine({ ...checked, pullRequestSinceGate: true })).toBe(
    "Next step: none: the PR is open and waits for the user",
  );
});

test("after a red full check at the sha of the last gate the next step is to fix it, then the gaps of the gate", () => {
  const green: LastCheck = { sha: head, tier: "fast", ok: true, summary: "all pass" };
  const red: LastCheck = { sha: head, tier: "full", ok: false, summary: "e2e: failed with exit 1" };
  const gated: FoldedState = {
    ...empty,
    intent,
    proofs: [proof],
    lastCheck: red,
    lastFastCheck: green,
    lastFullCheck: red,
    fullCheckSinceGate: red,
    tryRecord: { none: true, reason: "a CLI" },
    lastNote: "done",
    gates: [head],
  };
  expect(lastLine(gated)).toBe(
    `Next step: fix the failed full check at ${head} first: e2e: failed with exit 1`,
  );
  expect(lastLine(gated, false)).toBe(
    "Next step: commit the changes: the gate needs a clean task worktree",
  );
  const fixed = sessionStartContext({
    task: id,
    state: gated,
    head: "def",
    clean: true,
    taskText,
    hasFullChecks: true,
  });
  expect(fixed.split("\n").at(-1)).toBe(
    "Next step: run the fast checks at HEAD until they pass: tenbox check TEN-1",
  );
});

test("after a gate.passed on a project without a full check the next step opens the PR", () => {
  const gated: FoldedState = { ...empty, gates: [head] };
  const text = sessionStartContext({
    task: id,
    state: gated,
    head,
    clean: true,
    taskText,
    hasFullChecks: false,
  });
  expect(text.split("\n").at(-1)).toBe("Next step: open the PR: tenbox pr TEN-1");
});

test("with scenarios the context lists them and the Try runs, and after a green full check the next step is the Try", () => {
  const scenarios = ["list the items", "add an item"];
  const gated: FoldedState = {
    ...empty,
    tryRecord: { scenarios },
    gates: [head],
    lastFullCheck: fullAtHead,
    fullCheckSinceGate: fullAtHead,
  };
  expect(lastLine(gated)).toBe(
    `Next step: wait for the Try on ${head}: tenbox next TEN-1 starts it again`,
  );
  expect(context(gated)).toContain("Try: 2 scenarios, no Try run yet");
  const failedRun = { sha: head, ok: false, errors: ["e1", "e2"] };
  const ran: FoldedState = { ...gated, tryRuns: [failedRun], tryRunsSinceGate: [failedRun] };
  expect(context(ran)).toContain("Try: 2 scenarios, last run failed with 2 errors");
  expect(lastLine(ran)).toBe(
    "Next step: fix the errors of the Try run first, then pass the gate again: e1; e2",
  );
  const green: FoldedState = { ...gated, tryRuns: [{ sha: head, ok: true, errors: [] }] };
  expect(context(green)).toContain("Try: 2 scenarios, last run green");
});

test("the context lists each Try run with its errors and each runtime.failed with its reason", () => {
  const gated: FoldedState = {
    ...empty,
    tryRecord: { scenarios: ["s"] },
    gates: [head],
    lastFullCheck: fullAtHead,
    fullCheckSinceGate: fullAtHead,
    tryRuns: [
      { sha: "old", ok: false, errors: ["e1", "e2"] },
      { sha: head, ok: true, errors: [] },
    ],
    runtimeFailures: [{ sha: "older", reason: "Docker is not running" }],
  };
  const lines = context(gated).split("\n");
  expect(lines).toContain("Try run at old: failed");
  expect(lines).toContain("- e1");
  expect(lines).toContain("- e2");
  expect(lines).toContain(`Try run at ${head}: green`);
  expect(lines).toContain("Runtime failed at older: Docker is not running");
});

test("after a runtime.failed at the gate the next step names the reason and says to fix it or ask", () => {
  const failed: FoldedState = {
    ...empty,
    tryRecord: { scenarios: ["s"] },
    gates: [head],
    lastFullCheck: fullAtHead,
    fullCheckSinceGate: fullAtHead,
    runtimeFailures: [{ sha: head, reason: "compose.yaml is not supported: volumes" }],
    runtimeFailuresSinceGate: [{ sha: head, reason: "compose.yaml is not supported: volumes" }],
  };
  const step = lastLine(failed);
  expect(step).toContain("compose.yaml is not supported: volumes");
  expect(step).toContain("tenbox ask TEN-1");
  expect(step).toContain("fix it when the cause is in the project");
});

test("the try agent has a name and a prompt with the task id and the address", () => {
  expect(PLUGIN_AGENT.try).toBe("tenbox:try");
  expect(tryPrompt({ task: id, address: "http://localhost:3000" })).toContain("TEN-1");
  expect(tryPrompt({ task: id, address: "http://localhost:3000" })).toContain(
    "http://localhost:3000",
  );
  expect(tryPrompt({ task: id, address: "http://localhost:3000" })).toContain(
    "tenbox try show TEN-1",
  );
  expect(trySessionName(mergeManifest([]).names, id)).toBe("tenbox-TEN-1-try");
});

test("the next step after a red full check shows its output after the summary", () => {
  const red: LastCheck = {
    sha: head,
    tier: "full",
    ok: false,
    summary: "e2e: failed with exit 1",
    output: "check e2e: exit 1\nExpected 1, got 2",
  };
  const gated: FoldedState = {
    ...empty,
    intent,
    proofs: [proof],
    lastCheck: red,
    lastFullCheck: red,
    fullCheckSinceGate: red,
    gates: [head],
  };
  const context = sessionStartContext({
    task: id,
    state: gated,
    head,
    clean: true,
    taskText,
    hasFullChecks: true,
  });
  expect(context).toContain(
    `fix the failed full check at ${head} first: e2e: failed with exit 1\ncheck e2e: exit 1\nExpected 1, got 2`,
  );
});
