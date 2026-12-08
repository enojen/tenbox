import { usageError } from "./errors/usage.ts";

export type TaskId = string & { readonly __brand: "TaskId" };

const SAFE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function isSafeName(raw: string): boolean {
  return SAFE_NAME_PATTERN.test(raw);
}

export function taskId(raw: string): TaskId {
  if (!isSafeName(raw)) {
    throw usageError(`task id "${raw}": letters, digits, _ and - only`);
  }
  return raw as TaskId;
}

export type LaneId = string & { readonly __brand: "LaneId" };

const LANE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export function isLaneId(raw: string): boolean {
  return LANE_ID_PATTERN.test(raw);
}

export function laneId(raw: string): LaneId {
  if (!isLaneId(raw)) {
    throw usageError(`lane id "${raw}": a-z, 0-9 and - only`);
  }
  return raw as LaneId;
}

export type ProjectId = string & { readonly __brand: "ProjectId" };

const PROJECT_ID_LENGTH = 6;
const PROJECT_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

const PROJECT_ID_PATTERN = new RegExp(`^[${PROJECT_ID_ALPHABET}]{${PROJECT_ID_LENGTH}}$`);

export function isProjectId(raw: string): boolean {
  return PROJECT_ID_PATTERN.test(raw);
}

export function projectId(raw: string): ProjectId {
  if (!isProjectId(raw)) {
    throw usageError(`project id "${raw}": 6 characters, a-z and 0-9`);
  }
  return raw as ProjectId;
}

function randomChars(): string {
  const random = crypto.getRandomValues(new Uint8Array(PROJECT_ID_LENGTH));
  return Array.from(random, (n) => PROJECT_ID_ALPHABET[n % PROJECT_ID_ALPHABET.length]).join("");
}

export function newProjectId(): ProjectId {
  return projectId(randomChars());
}

export function newEventId(): string {
  return Bun.randomUUIDv7();
}
