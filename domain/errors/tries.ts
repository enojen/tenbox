import { TenboxError } from "./index.ts";

export function noTryDatabaseError(): TenboxError {
  return new TenboxError(
    "the manifest has no try database: add try.database { service, path } to tenbox.yaml",
    "no-try-database",
  );
}

export function tryDbError(reason: string): TenboxError {
  return new TenboxError(`the query failed: ${reason}`, "try-db");
}

export function tryCallError(reason: string): TenboxError {
  return new TenboxError(`the call got no answer: ${reason}`, "try-call");
}

export function unreportedScenariosError(scenarios: number[]): TenboxError {
  const list = scenarios.join(", ");
  return new TenboxError(
    `scenario ${list} has no report: run tenbox try scenario for each, then try done again`,
    "unreported-scenarios",
    { scenarios },
  );
}
