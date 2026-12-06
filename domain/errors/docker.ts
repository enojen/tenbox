import { TenboxError } from "./index.ts";

export function dockerError(subcommand: string, reason: string): TenboxError {
  return new TenboxError(`docker ${subcommand} failed: ${reason}`, "docker");
}

export function composeUnsupportedError(reasons: string[]): TenboxError {
  return new TenboxError(
    `compose.yaml is not supported: ${reasons.join("; ")}`,
    "compose-unsupported",
  );
}
