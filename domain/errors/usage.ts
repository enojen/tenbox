import { TenboxError } from "./index.ts";

const USAGE = "usage";

export function usageError(message: string): TenboxError {
  return new TenboxError(message, USAGE);
}

export function isUsageError(e: unknown): boolean {
  return e instanceof TenboxError && e.code === USAGE;
}
