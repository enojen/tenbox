import { TenboxError } from "./index.ts";

export function tryRecordsError(reason: string): TenboxError {
  return new TenboxError(`the try sidecar gave no records: ${reason}`, "try-records");
}

export function unreportedScenariosError(scenarios: number[]): TenboxError {
  const list = scenarios.join(", ");
  return new TenboxError(
    `scenario ${list} has no report: run tenbox try scenario for each, then try done again`,
    "unreported-scenarios",
    { scenarios },
  );
}
