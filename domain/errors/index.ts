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

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const issueLines = (error: z.ZodError): string[] =>
  error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);

export type FailedState = `failed: ${string}`;

export const failedState = (e: unknown): FailedState => `failed: ${errorMessage(e)}`;
