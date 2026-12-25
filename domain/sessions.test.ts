import { expect, test } from "bun:test";
import type { FoldedTask, GateGap, LastCheck, TaskState } from "./events.ts";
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
const empty: TaskState = {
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
  base: null,
};
const head = "abc";
const taskText = { title: "Cancel a booking", description: "A cancelled booking frees its slot." };

interface FoldedChange extends Partial<Omit<FoldedTask, "state">> {
  state?: Partial<TaskState>;
}

const folded = (change: FoldedChange = {}): FoldedTask => {
  const { state, ...answer } = change;
  return {
    step: "worker",
    sha: null,
    gaps: ["intent", "fast-check", "review", "try", "note"],
    unproved: [],
    card: null,
    failed_full_check: null,
    try_failure: null,
    waits_for: null,
    ...answer,
    state: { ...empty, ...state },
  };
};
const context = (change: FoldedChange = {}) =>
  sessionStartContext({ task: id, taskText, folded: folded(change) });
const lastLine = (change: FoldedChange) => context(change).split("\n").at(-1);
const intent = { goal: "Cancel a booking", behaviours: ["frees the slot"], new_files: ["a.ts"] };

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
  const reviews = [{ items: [{ file: "old.ts", reason: "fixed" }] }, { items: [item] }];
  expect(context({ state: { reviews } })).toContain(
    ["Reviews: 2", "Open items of the last review:", "- a.ts:3: r"].join("\n"),
  );
});

test("the context of a task with no records says so and asks for the intent", () => {
  expect(context()).toBe(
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
  const text = context({
    gaps: ["proof", "fast-check", "review", "try", "note"],
    unproved: ["frees the slot"],
    state: {
      intent,
      decisions: ["d1"],
      last_check: { sha: "abc", tier: "fast", ok: false, summary: "unit: failed" },
      running_sessions: ["s-2"],
    },
  });
  expect(text).toBe(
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
      "Running sessions: s-2",
      'Next step: prove "frees the slot", a red test first: tenbox proof TEN-1 --behaviour B --file F --test T --failure X',
    ].join("\n"),
  );
});

test("the context says when the task has no description, or could not be read", () => {
  const firstLines = (text: TaskTextState) =>
    sessionStartContext({ task: id, taskText: text, folded: folded() }).split("\n").slice(0, 2);
  expect(firstLines({ title: "Cancel a booking", description: null })).toEqual([
    "Task TEN-1: Cancel a booking",
    "Description: none",
  ]);
  expect(firstLines("failed: no Tenport")).toEqual([
    "Task TEN-1: could not be read from Tenport (failed: no Tenport); go on without it.",
    "Tenbox task TEN-1: the folded state of its events.",
  ]);
});

test("the next step of the worker follows the first gap that Tenport answers, then the gate itself", () => {
  const steps: [GateGap[], string][] = [
    [["clean-worktree", "fast-check"], "commit the changes: the gate needs a clean task worktree"],
    [["fast-check"], "run the fast checks at HEAD until they pass: tenbox check TEN-1"],
    [["review"], "review the diff with the reviewer subagent tenbox:reviewer"],
    [["try"], "write Try: tenbox try write TEN-1 --scenario S... | --none --reason R"],
    [["note"], "write a note: tenbox record note TEN-1 --text T"],
    [[], "pass the gate: tenbox done TEN-1"],
  ];
  for (const [gaps, step] of steps) expect(lastLine({ gaps })).toBe(`Next step: ${step}`);
  const proved = context({
    gaps: [],
    state: { intent, try_record: { none: true, reason: "a CLI" } },
  });
  expect(proved).toContain("Try: no Try: a CLI");
  expect(proved).toContain("- frees the slot (proved)");
});

test("the steps check, try, pr-worker and none each have their next step", () => {
  expect(lastLine({ step: "check", sha: head })).toBe(
    `Next step: wait for the full check on a clean clone of ${head}: tenbox next TEN-1 starts it again`,
  );
  expect(lastLine({ step: "try", sha: head })).toBe(
    `Next step: wait for the Try on ${head}: tenbox next TEN-1 starts it again`,
  );
  expect(lastLine({ step: "pr-worker", sha: head })).toBe(
    "Next step: open the PR: tenbox pr TEN-1",
  );
  expect(lastLine({ step: "none" })).toBe("Next step: none: the PR is open and waits for the user");
});

test("an open card is shown with its options and makes the next step none", () => {
  const card = { card: "c1", question: "Which one?", options: ["a", "b"] };
  const answered = { card: "c0", question: "First?", options: [], answer: "yes" };
  const text = context({ step: "none", card, state: { cards: [answered, card] } });
  expect(text).toContain("Answered card c0: First? Answer: yes");
  expect(text).toContain("Open card c1: Which one? (options: a | b)");
  expect(text.split("\n").at(-1)).toBe(
    "Next step: none: a decision card is open and waits for an answer",
  );
});

test("a red full check at the gate comes before the gaps in the next step", () => {
  const red: LastCheck = { sha: head, tier: "full", ok: false, summary: "e2e: failed with exit 1" };
  expect(lastLine({ failed_full_check: red, gaps: ["fast-check"] })).toBe(
    `Next step: fix the failed full check at ${head} first: e2e: failed with exit 1`,
  );
});

test("the context lists the scenarios, each Try run with its errors and each runtime.failed with its reason", () => {
  const state = {
    try_record: { scenarios: ["list the items", "add an item"] },
    try_runs: [
      { sha: "old", ok: false, errors: ["e1", "e2"] },
      { sha: head, ok: true, errors: [] },
    ],
    runtime_failures: [{ sha: "older", reason: "Docker is not running" }],
  };
  const lines = context({ state }).split("\n");
  expect(lines).toContain("Try: 2 scenarios, last run green");
  expect(lines).toContain("Try run at old: failed");
  expect(lines).toContain("- e1");
  expect(lines).toContain("- e2");
  expect(lines).toContain(`Try run at ${head}: green`);
  expect(lines).toContain("Runtime failed at older: Docker is not running");
  expect(context({ state: { try_record: state.try_record } })).toContain(
    "Try: 2 scenarios, no Try run yet",
  );
});

test("a red Try run at the gate makes the next step its errors and the two ways to go on", () => {
  expect(lastLine({ try_failure: { errors: ["e1", "e2"] } })).toBe(
    "Next step: the Try run failed: e1; e2. Fix the code: commit, then pass the gate again with tenbox done TEN-1. Or fix the scenarios: tenbox try write TEN-1 --scenario S..., then tenbox next TEN-1 runs a new Try on the same sha",
  );
});

test("a runtime.failed at the gate makes the next step name the reason and say to fix it or ask", () => {
  const step = lastLine({ try_failure: { reason: "compose.yaml is not supported: volumes" } });
  expect(step).toContain("compose.yaml is not supported: volumes");
  expect(step).toContain("tenbox ask TEN-1");
  expect(step).toContain("fix it when the cause is in the project");
});

test("the try agent has a name and a prompt with the task id and the address", () => {
  expect(PLUGIN_AGENT.try).toBe("tenbox:try");
  expect(
    tryPrompt({ task: id, address: "http://localhost:3000", taskWorktree: "/wt/demo/TEN-1" }),
  ).toContain("TEN-1");
  expect(
    tryPrompt({ task: id, address: "http://localhost:3000", taskWorktree: "/wt/demo/TEN-1" }),
  ).toContain("http://localhost:3000");
  expect(
    tryPrompt({ task: id, address: "http://localhost:3000", taskWorktree: "/wt/demo/TEN-1" }),
  ).toContain("tenbox try show TEN-1");
  const withoutRuntime = tryPrompt({ task: id, address: null, taskWorktree: "/wt/demo/TEN-1" });
  expect(withoutRuntime).toContain("/wt/demo/TEN-1");
  expect(withoutRuntime).not.toContain("http");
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
  expect(context({ failed_full_check: red })).toContain(
    `fix the failed full check at ${head} first: e2e: failed with exit 1\ncheck e2e: exit 1\nExpected 1, got 2`,
  );
});

test("an unknown step shows in plain words in the context", () => {
  expect(lastLine({ step: "merge" })).toBe(
    'Next step: this Tenbox does not know the step "merge": update Tenbox, then run: tenbox next TEN-1',
  );
});

test("an unknown gate gap shows as its own text, a known one keeps its text", () => {
  expect(lastLine({ gaps: ["license"] })).toBe("Next step: license");
  expect(lastLine({ gaps: ["note"] })).toBe(
    "Next step: write a note: tenbox record note TEN-1 --text T",
  );
});
