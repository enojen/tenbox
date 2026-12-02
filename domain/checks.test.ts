import { expect, test } from "bun:test";
import { type CheckOutcome, hasFailed, summarizeChecks } from "./checks.ts";

const RUN: CheckOutcome = {
  name: "unit",
  command: "bun test",
  exit_code: 0,
  duration_ms: 10,
  timed_out: false,
  flaky: false,
  log: ".tenbox/checks/unit.log",
};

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
