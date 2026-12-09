import { expect, test } from "bun:test";
import { errorsAndWarningsOf } from "./tries.ts";

const CALL = { method: "POST", path: "/projects" };

test("errorsAndWarningsOf takes the message of each ERROR and WARN line, with the call", () => {
  const lines = [
    '{"level":"ERROR","fields":{"message":"insert failed"}}',
    '{"level":"INFO","fields":{"message":"request"}}',
    '{"level":"WARN","fields":{"message":"slow"}}',
  ];
  expect(errorsAndWarningsOf(lines, CALL)).toEqual({
    errors: ["log ERROR in POST /projects: insert failed"],
    warnings: ["log WARN in POST /projects: slow"],
  });
});

test("errorsAndWarningsOf without a call says no call, and keeps a line with no message whole", () => {
  const line = '{"level":"WARN","target":"tenport"}';
  expect(errorsAndWarningsOf([line])).toEqual({ errors: [], warnings: [`log WARN: ${line}`] });
});

test("errorsAndWarningsOf counts a panic line as an error and skips other text", () => {
  const panic = "thread 'main' panicked at src/main.rs:4:5:";
  expect(errorsAndWarningsOf([panic, "started", "ERROR in text"])).toEqual({
    errors: [`panic: ${panic}`],
    warnings: [],
  });
});
