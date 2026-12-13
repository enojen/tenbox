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

const REPEATED_QUERY_LIMIT = 3;

const QueryLogLineSchema = z.object({
  fields: z.object({ summary: z.string(), "db.statement": z.string() }),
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

interface RepeatedQuery {
  summary: string;
  times: number;
}

export function repeatedQueriesOf(lines: string[], call: CallOfLines): string[] {
  const queries = new Map<string, RepeatedQuery>();
  for (const line of lines) countQuery(queries, line);
  return [...queries.values()]
    .filter((query) => query.times >= REPEATED_QUERY_LIMIT)
    .map(
      (query) => `N+1 in ${call.method} ${call.path}: ${query.summary} ran ${query.times} times`,
    );
}

interface LoggedQuery {
  summary: string;
  sql: string;
}

function queryOfLine(line: string): LoggedQuery | null {
  const checked = jsons.check(QueryLogLineSchema, line);
  if (!checked.ok) return null;
  const { summary, "db.statement": statement } = checked.value.fields;
  return { summary, sql: statement.trim() || summary };
}

function countQuery(queries: Map<string, RepeatedQuery>, line: string): void {
  const query = queryOfLine(line);
  if (query === null) return;
  const { summary, sql } = query;
  const counted = queries.get(sql) ?? { summary, times: 0 };
  queries.set(sql, { summary, times: counted.times + 1 });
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
  const own = linesOfRequest(lines, call.request_id);
  const found = errorsAndWarningsOf(own, call);
  return { ...found, warnings: [...found.warnings, ...repeatedQueriesOf(own, call)] };
}

const TENBOX_QUERY_MARK = "/* tenbox */";

const WHERE_WORD = /\bwhere\b/i;
const FULL_SCAN = /^SCAN (?:TABLE )?(\w+)$/;

export function withoutTenboxQueries(records: SidecarRecord[]): SidecarRecord[] {
  return records.filter(
    (record) =>
      record.kind !== SIDECAR_RECORD_KIND.query || !record.sql.startsWith(TENBOX_QUERY_MARK),
  );
}

export function explainQuery(sql: string): string {
  return `${TENBOX_QUERY_MARK} EXPLAIN QUERY PLAN ${sql}`;
}

export interface CallQuery extends LoggedQuery {
  call: CallOfLines;
}

export function queriesWithWhereOfScenario(
  records: SidecarRecord[],
  lines: string[],
  scenario: number,
): CallQuery[] {
  const calls = tiedCalls(records).filter((call) => call.scenario === scenario);
  const queries = new Map<string, CallQuery>();
  for (const call of calls) {
    for (const line of linesOfRequest(lines, call.request_id))
      addQueryWithWhere(queries, line, call);
  }
  return [...queries.values()];
}

function addQueryWithWhere(queries: Map<string, CallQuery>, line: string, call: CallOfLines): void {
  const query = queryOfLine(line);
  if (query === null || !WHERE_WORD.test(query.sql) || queries.has(query.sql)) return;
  queries.set(query.sql, { ...query, call });
}

const PlanSchema = z.object({ rows: z.array(z.object({ detail: z.string() })) });

export function planDetailsOf(text: string): string[] {
  const checked = jsons.check(PlanSchema, text);
  return checked.ok ? checked.value.rows.map((row) => row.detail) : [];
}

export function fullScanTablesOf(details: string[]): string[] {
  return details.flatMap((detail) => {
    const table = FULL_SCAN.exec(detail)?.[1];
    return table === undefined ? [] : [table];
  });
}

export function fullScanWarnings(query: CallQuery, details: string[]): string[] {
  const { call, summary } = query;
  return fullScanTablesOf(details).map(
    (table) => `SCAN in ${call.method} ${call.path}: ${summary} reads the whole table ${table}`,
  );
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

export function filesOfTryCode(input: { changed: string[]; globs: string[] }): string[] {
  const matchers = input.globs.map((glob) => new Bun.Glob(glob));
  return input.changed.filter((file) => matchers.some((matcher) => matcher.match(file)));
}
