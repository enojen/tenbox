import { z } from "zod";
import { tryRecordsError, trySidecarError } from "./errors/tries.ts";
import { jsons } from "./utils.ts";

const RECORD_ITEMS = 50;
const BYTES_PER_KIB = 1024;
const RECORD_KIB = 64;

const TRY_RECORD_LIMIT = { items: RECORD_ITEMS, bytes: RECORD_KIB * BYTES_PER_KIB } as const;

export interface Limited<T> {
  value: T;
  truncated: boolean;
}

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

function fitsInRecord(value: unknown): boolean {
  return byteLength(JSON.stringify(value)) <= TRY_RECORD_LIMIT.bytes;
}

export function limitItems<T>(items: T[]): Limited<T[]> {
  const kept = items.slice(0, TRY_RECORD_LIMIT.items);
  while (kept.length > 0 && !fitsInRecord(kept)) kept.pop();
  return { value: kept, truncated: kept.length < items.length };
}

function limitText(text: string): Limited<string> {
  if (byteLength(text) <= TRY_RECORD_LIMIT.bytes) return { value: text, truncated: false };
  const bytes = encoder.encode(text).slice(0, TRY_RECORD_LIMIT.bytes);
  const kept = new TextDecoder().decode(bytes).replace(/�$/, "");
  return { value: kept, truncated: true };
}

function answerOf(text: string): unknown {
  return jsons.parse(text) ?? text;
}

export function limitAnswer(text: string): Limited<unknown> {
  const limited = limitText(text);
  if (limited.truncated) return limited;
  return { value: answerOf(text), truncated: false };
}

export function truncatedField(truncated: boolean): { truncated?: true } {
  return truncated ? { truncated: true } : {};
}

export const SIDECAR_RECORD_KIND = { call: "call", query: "query" } as const;

const RecordTimeFields = {
  started_at: z.string(),
  duration_ms: z.number(),
  scenario: z.number().nullable(),
};

const CallRecordSchema = z.object({
  kind: z.literal(SIDECAR_RECORD_KIND.call),
  method: z.string(),
  path: z.string(),
  body: z.unknown(),
  status: z.number(),
  answer: z.unknown(),
  request_id: z.string().exactOptional(),
  ...RecordTimeFields,
});

const QueryRecordSchema = z.object({
  kind: z.literal(SIDECAR_RECORD_KIND.query),
  sql: z.string(),
  rows: z.array(z.unknown()).exactOptional(),
  error: z.string().exactOptional(),
  ...RecordTimeFields,
});

const SidecarRecordSchema = z.discriminatedUnion("kind", [CallRecordSchema, QueryRecordSchema]);

export type SidecarRecord = z.infer<typeof SidecarRecordSchema>;

const SidecarRecordsSchema = z.object({ records: z.array(SidecarRecordSchema) });

export function readSidecarRecords(text: string): SidecarRecord[] {
  const checked = jsons.check(SidecarRecordsSchema, text);
  if (!checked.ok) throw tryRecordsError(checked.issues.join("; "));
  return checked.value.records;
}

const StartedScenarioSchema = z.object({ scenario: z.number().nullable() });

export function readStartedScenario(text: string): number | null {
  const checked = jsons.check(StartedScenarioSchema, text);
  if (!checked.ok) throw trySidecarError(checked.issues.join("; "));
  return checked.value.scenario;
}

export function bodyText(body: unknown): string | null {
  if (body === null || body === undefined) return null;
  return typeof body === "string" ? body : JSON.stringify(body);
}

const RequestLogLineSchema = z.object({ span: z.object({ request_id: z.string() }) });

export function linesOfRequest(lines: string[], requestId: string): string[] {
  return lines.filter((line) => requestIdOfLine(line) === requestId);
}

function requestIdOfLine(line: string): string | null {
  const checked = jsons.check(RequestLogLineSchema, line);
  return checked.ok ? checked.value.span.request_id : null;
}

export function newRecords(records: SidecarRecord[], sentTimes: string[]): SidecarRecord[] {
  const sent = new Set(sentTimes);
  return records.filter((record) => !sent.has(record.started_at));
}
