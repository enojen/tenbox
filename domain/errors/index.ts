import type { z } from "zod";

export class TenboxError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "TenboxError";
  }
}

export function badFileError(file: string, issues: string[]): TenboxError {
  return new TenboxError(`${file} is not valid: ${issues.join("; ")}`, "bad-file", issues);
}

export function badInputError(what: string, issues: string[]): TenboxError {
  return new TenboxError(`${what} is not valid: ${issues.join("; ")}`, "bad-input", issues);
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const issueLines = (error: z.ZodError): string[] =>
  error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);

export type FailedState = `failed: ${string}`;

export const failedState = (e: unknown): FailedState => `failed: ${errorMessage(e)}`;
