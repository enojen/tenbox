import { expect, test } from "bun:test";
import type { FoldedState } from "./events.ts";
import { taskId } from "./ids.ts";
import { mergeManifest } from "./manifests.ts";
import { readSessionStartInput, sessionName, sessionStartContext } from "./sessions.ts";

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
  lastNote: null,
  tryRecord: null,
  gates: [],
};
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

test("the context of a task with no records says so and asks for the intent", () => {
  expect(sessionStartContext({ task: id, state: empty })).toBe(
    [
      "Tenbox task TEN-1: the folded state of its events.",
      "Intent: none",
      "Decisions: none",
      "Last check: none",
      "Last note: none",
      "Try: not written",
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
  expect(sessionStartContext({ task: id, state })).toBe(
    [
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
      'Next step: prove "frees the slot", a red test first: tenbox proof TEN-1 --behaviour B --file F --test T --failure X',
    ].join("\n"),
  );
});

test("after the proofs the next step is Try, then the note, then nothing", () => {
  const proved: FoldedState = { ...empty, intent, proofs: [proof] };
  const tried: FoldedState = { ...proved, tryRecord: { none: true, reason: "a CLI" } };
  const noted: FoldedState = { ...tried, lastNote: "done" };
  const lastLine = (state: FoldedState) =>
    sessionStartContext({ task: id, state }).split("\n").at(-1);
  expect(lastLine(proved)).toBe("Next step: write Try: tenbox try write TEN-1 --none --reason R");
  expect(lastLine(tried)).toBe("Next step: write a note: tenbox record note TEN-1 --text T");
  expect(lastLine(noted)).toBe("Next step: every record is written");
  expect(sessionStartContext({ task: id, state: noted })).toContain("Try: no Try: a CLI");
  expect(sessionStartContext({ task: id, state: noted })).toContain("- frees the slot (proved)");
});
