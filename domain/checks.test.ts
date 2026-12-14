import { expect, test } from "bun:test";
import { type CheckOutcome, outputEnd, printedCheck } from "./checks.ts";

const OUTCOME: CheckOutcome = {
  name: "unit",
  command: "bun test",
  exit_code: 1,
  rerun_exit_code: 0,
  duration_ms: 10,
  timed_out: false,
  log: ".tenbox/checks/unit.log",
  output: "boom",
};

test("a printed check is the outcome without its output", () => {
  const { output: _output, ...printed } = OUTCOME;
  expect(printedCheck(OUTCOME)).toEqual(printed);
});

test("a short output stays whole", () => {
  expect(outputEnd("a\nb")).toBe("a\nb");
});

test("an output over 64 KiB keeps its last 64 KiB, the end stays", () => {
  const end = outputEnd(`${"é".repeat(40_000)}\nthe end`);
  expect(new TextEncoder().encode(end).length).toBeLessThanOrEqual(64 * 1024);
  expect(end).toEndWith("\nthe end");
  expect(end).not.toStartWith("\uFFFD");
});
