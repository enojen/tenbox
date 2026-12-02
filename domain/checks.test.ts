import { expect, test } from "bun:test";
import {
  type CheckOutcome,
  type CheckResult,
  hasFailed,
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
  flaky: false,
  log: ".tenbox/checks/unit.log",
};

const RESULT: CheckResult = {
  ok: true,
  task: "T-1",
  worktree: "/wt/demo/T-1",
  commit: "c",
  checks: [RUN],
  summary: "all pass",
  file: ".tenbox/checks.json",
  tier: "fast",
};

test("a check result that tenbox check writes is read", () => {
  expect(readCheckResult(JSON.stringify(RESULT), FILE)).toEqual(RESULT);
});

test("a check result with a baseline, from before the baseline was removed, is bad-file", () => {
  const old = { ...RUN, flaky: [], new_failures: [], baseline: { sha: "b" } };
  const text = JSON.stringify({ ...RESULT, checks: [old] });
  expect(() => readCheckResult(text, FILE)).toThrow(`${FILE} is not valid: checks.0.flaky`);
});

test("a check result without tier is bad-file", () => {
  const { tier: _, ...old } = RESULT;
  expect(() => readCheckResult(JSON.stringify(old), FILE)).toThrow(
    expect.objectContaining({ code: "bad-file" }),
  );
});

test("a check fails on a non-zero exit code; a flaky check passed on its rerun", () => {
  const failing = { ...RUN, exit_code: 1 };
  const flaky = { ...RUN, flaky: true };
  expect([hasFailed(RUN), hasFailed(flaky), hasFailed(failing)]).toEqual([false, false, true]);
});

test("the summary names each failed check with its log, then each flaky one", () => {
  const failing = { ...RUN, name: "lint", exit_code: 1, log: ".tenbox/checks/lint.log" };
  const late = { ...RUN, name: "e2e", exit_code: 124, timed_out: true, log: "e2e.log" };
  const flaky = { ...RUN, flaky: true };
  expect(summarizeChecks([RUN])).toBe("all 1 check(s) pass");
  expect(summarizeChecks([failing, late, flaky])).toBe(
    [
      "lint: failed with exit 1, log .tenbox/checks/lint.log",
      "e2e: timed out, log e2e.log",
      "unit: flaky, failed and then passed on the rerun, log .tenbox/checks/unit.log",
    ].join("\n"),
  );
});
