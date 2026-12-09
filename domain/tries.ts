import { z } from "zod";
import { tryRecordsError, trySidecarError } from "./errors/tries.ts";
import type { TryQueries } from "./manifests.ts";
import { jsons, objects } from "./utils.ts";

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

export interface ErrorsAndWarnings {
  errors: string[];
  warnings: string[];
}

interface CallOfLines {
  method: string;
  path: string;
}

const LOG_LEVEL = { error: "ERROR", warn: "WARN" } as const;
const PANIC_MARK = "panicked at";

const LevelLogLineSchema = z.object({
  level: z.string(),
  fields: z
    .object({ message: z.string().exactOptional(), error: z.string().exactOptional() })
    .exactOptional(),
});

function joinErrorsAndWarnings(parts: ErrorsAndWarnings[]): ErrorsAndWarnings {
  return {
    errors: parts.flatMap((part) => part.errors),
    warnings: parts.flatMap((part) => part.warnings),
  };
}

export function errorsAndWarningsOf(lines: string[], call?: CallOfLines): ErrorsAndWarnings {
  const where = call === undefined ? "" : ` in ${call.method} ${call.path}`;
  const found: ErrorsAndWarnings = { errors: [], warnings: [] };
  for (const line of lines) addLogLine(found, line, where);
  return found;
}

function addLogLine(found: ErrorsAndWarnings, line: string, where: string): void {
  if (line.includes(PANIC_MARK)) {
    found.errors.push(`panic: ${line}`);
    return;
  }
  const checked = jsons.check(LevelLogLineSchema, line);
  if (!checked.ok) return;
  const { level } = checked.value;
  const text = `log ${level}${where}: ${messageOf(checked.value) ?? line}`;
  if (level === LOG_LEVEL.error) found.errors.push(text);
  if (level === LOG_LEVEL.warn) found.warnings.push(text);
}

function messageOf(line: z.infer<typeof LevelLogLineSchema>): string | undefined {
  const { fields } = line;
  const message = fields?.message;
  if (message === undefined || fields?.error === undefined) return message;
  return `${message}: ${fields.error}`;
}

type CallRecord = Extract<SidecarRecord, { kind: typeof SIDECAR_RECORD_KIND.call }>;

interface TiedCall extends CallRecord {
  request_id: string;
}

function tiedCalls(records: SidecarRecord[]): TiedCall[] {
  return records.filter(
    (record): record is TiedCall =>
      record.kind === SIDECAR_RECORD_KIND.call && record.request_id !== undefined,
  );
}

function errorsAndWarningsOfCalls(calls: TiedCall[], lines: string[]): ErrorsAndWarnings {
  return joinErrorsAndWarnings(calls.map((call) => errorsAndWarningsOfCall(call, lines)));
}

function errorsAndWarningsOfCall(call: TiedCall, lines: string[]): ErrorsAndWarnings {
  return errorsAndWarningsOf(linesOfRequest(lines, call.request_id), call);
}

export function sqlOfLine(line: string, queries: TryQueries): string | null {
  const parsed = jsons.parse(line);
  if (!isMatch(parsed, queries.match)) return null;
  for (const field of queries.sql) {
    const value = valueAt(parsed, field);
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

function isMatch(parsed: unknown, match: Record<string, string>): boolean {
  if (!objects.isRecord(parsed)) return false;
  return Object.entries(match).every(([field, value]) => valueAt(parsed, field) === value);
}

function valueAt(value: unknown, field: string): unknown {
  if (!objects.isRecord(value)) return undefined;
  if (field in value) return value[field];
  const dots = [...field.matchAll(/\./g)].map((found) => found.index);
  const split = dots.find((index) => field.slice(0, index) in value);
  if (split === undefined) return undefined;
  return valueAt(value[field.slice(0, split)], field.slice(split + 1));
}

function recordsOfScenario(records: SidecarRecord[], scenario: number): SidecarRecord[] {
  return records.filter((record) => record.scenario === scenario);
}

export function queriesOfScenario(
  records: SidecarRecord[],
  lines: string[],
  scenario: number,
  queries: TryQueries,
): string[] {
  const calls = tiedCalls(recordsOfScenario(records, scenario));
  const own = calls.flatMap((call) => linesOfRequest(lines, call.request_id));
  const sqls = own.map((line) => sqlOfLine(line, queries)).filter((sql) => sql !== null);
  return [...new Set(sqls)];
}

export interface QueryPlan {
  sql: string;
  rows: unknown[];
}

export interface ScenarioTrace {
  records: unknown[];
  plans: QueryPlan[];
  changes: unknown[];
  truncated?: true;
}

export interface ScenarioTraceParts {
  records: SidecarRecord[];
  lines: string[];
  scenario: number;
  plans: QueryPlan[];
  changes: unknown[];
}

export function scenarioTraceOf(parts: ScenarioTraceParts): ScenarioTrace {
  const { records, lines, scenario, plans, changes } = parts;
  const traced = recordsOfScenario(records, scenario).map((record) => withLogs(record, lines));
  const kept = limitItems(traced);
  const keptPlans = limitItems(plans);
  const keptChanges = limitItems(changes);
  const truncated = kept.truncated || keptPlans.truncated || keptChanges.truncated;
  return {
    records: kept.value,
    plans: keptPlans.value,
    changes: keptChanges.value,
    ...truncatedField(truncated),
  };
}

function withLogs(record: SidecarRecord, lines: string[]): unknown {
  if (record.kind !== SIDECAR_RECORD_KIND.call || record.request_id === undefined) return record;
  return { ...record, logs: limitItems(linesOfRequest(lines, record.request_id)).value };
}

const PlanRowsSchema = z.object({ rows: z.array(z.unknown()) });

export function readPlanRows(text: string): unknown[] {
  const checked = jsons.check(PlanRowsSchema, text);
  if (!checked.ok) throw trySidecarError(checked.issues.join("; "));
  return checked.value.rows;
}

const ChangedTablesSchema = z.object({ tables: z.array(z.unknown()) });

export function readChangedTables(text: string): unknown[] {
  const checked = jsons.check(ChangedTablesSchema, text);
  if (!checked.ok) throw trySidecarError(checked.issues.join("; "));
  return checked.value.tables;
}

export function errorsAndWarningsOfScenario(
  records: SidecarRecord[],
  lines: string[],
  scenario: number,
): ErrorsAndWarnings {
  const calls = tiedCalls(records).filter((call) => call.scenario === scenario);
  return errorsAndWarningsOfCalls(calls, lines);
}

export function errorsAndWarningsOfNoScenario(
  records: SidecarRecord[],
  lines: string[],
): ErrorsAndWarnings {
  const calls = tiedCalls(records);
  const known = new Set(calls.map((call) => call.request_id));
  const unstarted = calls.filter((call) => call.scenario === null);
  const untied = lines.filter((line) => !known.has(requestIdOfLine(line) ?? ""));
  return joinErrorsAndWarnings([
    errorsAndWarningsOfCalls(unstarted, lines),
    errorsAndWarningsOf(untied),
  ]);
}
