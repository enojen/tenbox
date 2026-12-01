import { expect, test } from "bun:test";
import {
  type CheckOutcome,
  type CheckResult,
  hasNewFailures,
  readCheckResult,
  summarizeChecks,
} from "./checks.ts";

const FILE = "/t/.tenbox/checks.json";

const RUN: CheckOutcome = {
  name: "unit",
  cmd: "bun test",
  exit_code: 0,
  duration_ms: 10,
  timed_out: false,
  failures: 0,
  new_failures: [],
  flaky: [],
  fixed: [],
  baseline: { sha: "b", source: "main", failures: 0 },
  log: "checks/unit.log",
};

const RESULT: CheckResult = {
  ok: true,
  task: "T-1",
  worktree: "/wt/demo/T-1",
  commit: "c",
  base: { ref: "main", sha: "b" },
  checks: [RUN],
  summary: "all pass",
  file: ".tenbox/checks.json",
  tier: "fast",
};

test("a check result that tenbox check writes is read", () => {
  expect(readCheckResult(JSON.stringify(RESULT), FILE)).toEqual(RESULT);
});

test("a check result without flaky, from before flaky was written, is bad-file", () => {
  const { flaky: _, ...old } = RUN;
  const text = JSON.stringify({ ...RESULT, checks: [old] });
  expect(() => readCheckResult(text, FILE)).toThrow(`${FILE} is not valid: checks.0.flaky`);
});

test("a check result without tier is bad-file", () => {
  const { tier: _, ...old } = RESULT;
  expect(() => readCheckResult(JSON.stringify(old), FILE)).toThrow(
    expect.objectContaining({ code: "bad-file" }),
  );
});

test("only a new failure fails a check; a flaky line does not", () => {
  const failing = { ...RUN, new_failures: ["FAIL a"] };
  const flaky = { ...RUN, flaky: ["FAIL b"] };
  expect([hasNewFailures(RUN), hasNewFailures(flaky), hasNewFailures(failing)]).toEqual([
    false,
    false,
    true,
  ]);
});

test("the summary names each check with new failures, then each flaky one", () => {
  const failing = { ...RUN, name: "lint", new_failures: ["FAIL a"] };
  const flaky = { ...RUN, flaky: ["FAIL b"] };
  expect(summarizeChecks([RUN])).toBe("all 1 check(s) pass with no new failures");
  expect(summarizeChecks([failing, flaky])).toBe(
    "lint: 1 new failure(s)\n  FAIL a\nunit: 1 flaky (failed in one of the two runs)\n  FAIL b",
  );
});
