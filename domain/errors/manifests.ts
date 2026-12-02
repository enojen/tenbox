import { TenboxError } from "./index.ts";

export function manifestError(message: string, details?: unknown): TenboxError {
  return new TenboxError(message, "manifest", details);
}

export function manifestNotCommittedError(base: string): TenboxError {
  return new TenboxError(
    `tenbox.yaml is not committed on ${base}, or has local changes: commit tenbox.yaml on ${base}, then start again`,
    "manifest-not-committed",
  );
}

export function setupError(exitCode: number, command: string, output: string): TenboxError {
  return new TenboxError(`setup failed (exit ${exitCode}): ${command}`, "setup", { output });
}
