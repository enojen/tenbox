import { TenboxError } from "./index.ts";

export function ghError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`gh ${subcommand} failed: ${reason}`, "gh");
}

export function ghNoPrError(branch: string): TenboxError {
  return new TenboxError(`no open PR for ${branch} after gh ran`, "gh");
}

export function claudeError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`claude ${subcommand} failed: ${reason}`, "claude");
}

const NO_COMMAND = "no-command";

export function noCommandError(command: string | undefined): TenboxError {
  return new TenboxError(`${command} not found in PATH`, NO_COMMAND);
}

export function isNoCommandError(e: unknown): boolean {
  return e instanceof TenboxError && e.code === NO_COMMAND;
}

export function noDirError(dir: string): TenboxError {
  return new TenboxError(`directory ${dir} does not exist`, "no-dir");
}

export function settingsError(file: string, reason: string): TenboxError {
  return new TenboxError(`${file}: ${reason}`, "settings");
}

export const HTTP_ERROR_CODE = "http";

export function unansweredError(url: string, reason: string): TenboxError {
  return new TenboxError(`${url}: ${reason}`, HTTP_ERROR_CODE);
}

export function unexpectedAnswerError(url: string): TenboxError {
  return new TenboxError(`${url}: the answer is not the expected JSON`, HTTP_ERROR_CODE);
}
