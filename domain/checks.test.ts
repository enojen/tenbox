import { expect, test } from "bun:test";
import { type CheckOutcome, failedOutput, hasFailed, summarizeChecks } from "./checks.ts";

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

const lines = (count: number, prefix = "line") =>
  Array.from({ length: count }, (_, at) => `${prefix} ${at + 1}`).join("\n");

test("the output of a failed check is its last 200 lines, under its name", () => {
  const output = failedOutput([{ name: "unit", exit_code: 1, text: lines(250) }]);
  expect(output).toStartWith("check unit: exit 1\nline 51\n");
  expect(output).toEndWith("line 250");
  expect(output).not.toContain("line 50\n");
});

test("a short output stays whole, and each failed check has its own part", () => {
  const output = failedOutput([
    { name: "lint", exit_code: 1, text: "a\nb" },
    { name: "unit", exit_code: 3, text: "c" },
  ]);
  expect(output).toBe("check lint: exit 1\na\nb\n\ncheck unit: exit 3\nc");
});

test("the whole output is at most 32 KB: the end stays", () => {
  const output = failedOutput([
    { name: "unit", exit_code: 1, text: `${"x".repeat(100_000)}\nthe end` },
  ]);
  expect(new TextEncoder().encode(output).length).toBeLessThanOrEqual(32 * 1024);
  expect(output).toEndWith("the end");
});

test("no failed check gives no output", () => {
  expect(failedOutput([])).toBe("");
});
