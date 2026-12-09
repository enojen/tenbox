import { expect, test } from "bun:test";
import { errorsAndWarningsOf, sqlOfLine } from "./tries.ts";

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

function queryLine(summary: string, statement = ""): string {
  return JSON.stringify({
    level: "DEBUG",
    target: "sqlx::query",
    fields: { summary, "db.statement": statement },
  });
}

const QUERIES = {
  match: { target: "sqlx::query" },
  sql: ["fields.db.statement", "fields.summary"],
};

test("sqlOfLine takes the first sql field that is not empty, trimmed", () => {
  expect(sqlOfLine(queryLine("select a …", "\n\nselect a from t where x = ?\n"), QUERIES)).toBe(
    "select a from t where x = ?",
  );
  expect(sqlOfLine(queryLine("select 1", "  "), QUERIES)).toBe("select 1");
});

test("sqlOfLine gives null for a line that does not match, is no JSON or has no sql", () => {
  const other = JSON.stringify({ target: "tenport", fields: { summary: "select 1" } });
  const empty = JSON.stringify({ target: "sqlx::query", fields: {} });
  expect(sqlOfLine(other, QUERIES)).toBeNull();
  expect(sqlOfLine("select 1", QUERIES)).toBeNull();
  expect(sqlOfLine(empty, QUERIES)).toBeNull();
});

test("errorsAndWarningsOf adds the error field of a line to its message", () => {
  const line = '{"level":"WARN","fields":{"message":"the webhook failed","error":"missing field"}}';
  expect(errorsAndWarningsOf([line], CALL).warnings).toEqual([
    "log WARN in POST /projects: the webhook failed: missing field",
  ]);
});
