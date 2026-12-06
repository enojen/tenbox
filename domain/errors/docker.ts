import { CLAUDE_ERROR_CODE, NO_COMMAND_ERROR_CODE } from "./tools.ts";
import { TenboxError } from "./index.ts";

const DOCKER_ERROR_CODE = "docker";
const COMPOSE_UNSUPPORTED_ERROR_CODE = "compose-unsupported";

const RUNTIME_ERROR_CODES = [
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

export function isRuntimeError(e: unknown): boolean {
  return e instanceof TenboxError && RUNTIME_ERROR_CODES.includes(e.code);
}
