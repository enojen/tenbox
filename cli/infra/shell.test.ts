import { expect, test } from "bun:test";
import { shell } from "./shell.ts";

const TIMEOUT_MS = 300;
const SLOW_COMMAND_SECONDS = 5;
const MAX_WAIT_MS = 2_000;
const TIMEOUT_EXIT_CODE = 124;
const FAILED_EXIT_CODE = 3;

test("a timeout ends the command and its children, with exit code 124", async () => {
  const started = performance.now();
  const command = `sleep ${SLOW_COMMAND_SECONDS}; echo done`;
  const result = await shell.run(command, { cwd: process.cwd(), timeoutMs: TIMEOUT_MS });
  const waitedMs = performance.now() - started;
  expect(result).toMatchObject({ exitCode: TIMEOUT_EXIT_CODE, timedOut: true });
  expect(result.output).not.toContain("done");
  expect(waitedMs).toBeLessThan(MAX_WAIT_MS);
});

test("a command gives its exit code and both streams in order", async () => {
  const command = `echo out; echo err >&2; exit ${FAILED_EXIT_CODE} # a comment`;
  const result = await shell.run(command, { cwd: process.cwd(), timeoutMs: MAX_WAIT_MS });
  expect(result).toEqual({ exitCode: FAILED_EXIT_CODE, output: "out\nerr\n", timedOut: false });
});
