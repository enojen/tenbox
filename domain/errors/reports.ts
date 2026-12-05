import type { TenboxError } from "./index.ts";
import { usageError } from "./usage.ts";

export function badReportError(issues: string[]): TenboxError {
  return usageError(`the report is not valid: ${issues.join("; ")}`);
}
