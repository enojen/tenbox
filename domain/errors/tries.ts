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

export function tryNeededError(files: string[]): TenboxError {
  return new TenboxError(
    `no Try is refused: the task changes files that the running project is built from (${files.join(", ")}); write scenarios with tenbox try write <id> --scenario S`,
    "try-needed",
    { files },
  );
}
