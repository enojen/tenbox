import { TenboxError } from "./index.ts";

export function tryRecordsError(reason: string): TenboxError {
  return new TenboxError(`the try sidecar gave no records: ${reason}`, "try-records");
}

export function trySidecarError(reason: string): TenboxError {
  return new TenboxError(`the try sidecar did not answer: ${reason}`, "try-sidecar");
}

export function scenarioWithoutRecordsError(scenario: number): TenboxError {
  return new TenboxError(
    `scenario ${scenario} has no record of its own: run tenbox try scenario <id> ${scenario} --start, try it, then report it`,
    "scenario-without-records",
    { scenario },
  );
}

export function unreportedScenariosError(scenarios: number[]): TenboxError {
  const list = scenarios.join(", ");
  return new TenboxError(
    `scenario ${list} has no report: run tenbox try scenario for each, then try done again`,
    "unreported-scenarios",
    { scenarios },
  );
}

export function readingMissingError(scenario: number, trace: unknown): TenboxError {
  return new TenboxError(
    `scenario ${scenario} has no reading: read its scenario trace in details, then run tenbox try scenario <id> ${scenario} --reading <what the trace shows>`,
    "reading-missing",
    { scenario_trace: trace },
  );
}
