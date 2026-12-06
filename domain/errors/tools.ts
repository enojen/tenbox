import { TenboxError } from "./index.ts";

export function ghError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`gh ${subcommand} failed: ${reason}`, "gh");
}

export const CLAUDE_ERROR_CODE = "claude";

export function claudeError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`claude ${subcommand} failed: ${reason}`, CLAUDE_ERROR_CODE);
}

export const NO_COMMAND_ERROR_CODE = "no-command";

export function noCommandError(command: string | undefined): TenboxError {
  return new TenboxError(`${command} not found in PATH`, NO_COMMAND_ERROR_CODE);
}

export function isNoCommandError(e: unknown): boolean {
  return e instanceof TenboxError && e.code === NO_COMMAND_ERROR_CODE;
}

export function noDirError(dir: string): TenboxError {
  return new TenboxError(`directory ${dir} does not exist`, "no-dir");
}

export const HTTP_ERROR_CODE = "http";

export function unansweredError(url: string, reason: string): TenboxError {
  return new TenboxError(`${url}: ${reason}`, HTTP_ERROR_CODE);
}

export function unexpectedAnswerError(url: string): TenboxError {
  return new TenboxError(`${url}: the answer is not the expected JSON`, HTTP_ERROR_CODE);
}

export function tenportBusyError(retryAfterSeconds: number): TenboxError {
  return new TenboxError(
    `Tenport is busy: GitHub limits it; try again after ${retryAfterSeconds} seconds`,
    "tenport-busy",
  );
}
