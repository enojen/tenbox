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
