import { expect, test } from "bun:test";
import { errorsAndWarningsOf, fullScanTablesOf, repeatedQueriesOf } from "./tries.ts";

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

test("repeatedQueriesOf warns once for each query that runs three times or more in one call", () => {
  const runs = queryLine("select * from runs where project = ?");
  const lines = [queryLine("select * from projects"), runs, runs, runs, runs];
  expect(repeatedQueriesOf(lines, CALL)).toEqual([
    "N+1 in POST /projects: select * from runs where project = ? ran 4 times",
  ]);
});

test("repeatedQueriesOf tells queries apart by the whole statement and shows the summary", () => {
  const first = queryLine("select a …", "\n\nselect a from t where x = ?\n");
  const second = queryLine("select a …", "\n\nselect a from t where y = ?\n");
  expect(repeatedQueriesOf([first, second, first], CALL)).toEqual([]);
  expect(repeatedQueriesOf([first, first, first], CALL)).toEqual([
    "N+1 in POST /projects: select a … ran 3 times",
  ]);
});

test("errorsAndWarningsOf adds the error field of a line to its message", () => {
  const line = '{"level":"WARN","fields":{"message":"the webhook failed","error":"missing field"}}';
  expect(errorsAndWarningsOf([line], CALL).warnings).toEqual([
    "log WARN in POST /projects: the webhook failed: missing field",
  ]);
});

test("fullScanTablesOf gives each table that a plan reads whole, with no index", () => {
  const details = [
    "SCAN projects",
    "SCAN TABLE runs",
    "SCAN tasks USING INDEX tasks_by_project",
    "SEARCH users USING INDEX sqlite_autoindex_users_1 (id=?)",
    "SCAN CONSTANT ROW",
  ];
  expect(fullScanTablesOf(details)).toEqual(["projects", "runs"]);
});
