import { TenboxError } from "./index.ts";

export function noTenportError(): TenboxError {
  return new TenboxError("no Tenport; set TENPORT_URL and TENPORT_TOKEN", "no-tenport");
}
