import type { z } from "zod";
import { issueLines } from "./errors/index.ts";

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

interface JsonValid<T> {
  ok: true;
  value: T;
}

interface JsonInvalid {
  ok: false;
  issues: string[];
}

type JsonCheck<T> = JsonValid<T> | JsonInvalid;

const NOT_JSON = "not JSON";

function check<T>(schema: z.ZodType<T>, text: string): JsonCheck<T> {
  const value = parse(text);
  if (value === undefined) return { ok: false, issues: [NOT_JSON] };
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, issues: issueLines(parsed.error) };
}

export const jsons = { parse, check };

export const objects = {
  isRecord: (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value),
};

export const strings = {
  isWholeNumber: (text: string): boolean => /^[0-9]+$/.test(text),
  lastNonEmptyLine: <T extends string>(lines: T[]): T | undefined =>
    lines.findLast((line) => line !== ""),
};

const MS_PER_SECOND = 1000;

export const durations = { MS_PER_SECOND };
