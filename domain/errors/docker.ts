import { TenboxError } from "./index.ts";
import { CLAUDE_ERROR_CODE, NO_COMMAND_ERROR_CODE } from "./tools.ts";

const DOCKER_ERROR_CODE = "docker";
const COMPOSE_UNSUPPORTED_ERROR_CODE = "compose-unsupported";

const RUNTIME_NOT_READY_ERROR_CODE = "runtime-not-ready";

const RUNTIME_ERROR_CODES = [
  RUNTIME_NOT_READY_ERROR_CODE,
  DOCKER_ERROR_CODE,
  COMPOSE_UNSUPPORTED_ERROR_CODE,
  CLAUDE_ERROR_CODE,
  NO_COMMAND_ERROR_CODE,
];

export function dockerError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`docker ${subcommand} failed: ${reason}`, DOCKER_ERROR_CODE);
}

export function composeUnsupportedError(reasons: string[]): TenboxError {
  return new TenboxError(
    `compose.yaml is not supported: ${reasons.join("; ")}`,
    COMPOSE_UNSUPPORTED_ERROR_CODE,
  );
}

export function runtimeNotReadyError(reason: string): TenboxError {
  return new TenboxError(
    `the project runtime is not ready: ${reason}`,
    RUNTIME_NOT_READY_ERROR_CODE,
  );
}

export function isRuntimeError(e: unknown): boolean {
  return e instanceof TenboxError && RUNTIME_ERROR_CODES.includes(e.code);
}
