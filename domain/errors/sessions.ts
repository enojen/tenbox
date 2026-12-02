import { TenboxError } from "./index.ts";

export function noSessionError(id: string): TenboxError {
  return new TenboxError(`${id} has no background session; run: tenbox start ${id}`, "no-session");
}
